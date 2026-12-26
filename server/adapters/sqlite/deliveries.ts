import { join } from "node:path";
import type { DatabaseSync, SQLInputValue, SQLOutputValue } from "node:sqlite";
import { isDeepStrictEqual as isDeepEqual } from "node:util";
import type { ImagesRefusal, NewImages } from "../../core/ports/images.ts";
import { type Author, type Change, type Choice, type Decide, type ChooseEarly, type DecideEarly, type Delivery, deliveryStates, type EarlyStep, type Held, isTryAskedFor, isWaitingAtLimit, type Letter, type Line, type LongWaitChanges, type Mark, type Notice, type Pair, type QueueStore, type Reason, type ReasonKind, reasonTexts, type Resent, type SavedChange, type Sent, type SentByBot, type SentStretch, stopTexts } from "../../core/ports/deliveries.ts";
import { runStartTakenBack } from "../../core/ports/runs.ts";
import type { AppOffReason } from "../../core/ports/sessions.ts";
import type { TeamRules } from "../../core/ports/rooms.ts";
import type { LaterTextStore } from "../../core/ports/later-texts.ts";
import { createEarlyTries } from "./early-tries.ts";
import { createLaterLimits } from "./later-limits.ts";
import { createLaterTextStore, saveLeftWorks } from "./later-texts.ts";
import { createPullRequestLookStore } from "./pull-request-looks.ts";
import type { PullRequestLookStore } from "../../core/ports/pull-request-looks.ts";
import { createSilenceStore } from "./silences.ts";
import type { SilenceStore } from "../../core/ports/silences.ts";
import { createNoteStore } from "./notes.ts";
import { createRoomQueue, type RoomQueue, type Written } from "./room-queue.ts";
import type { RoomTurnsStore } from "../../core/ports/room-turns.ts";
import { createRoomTurnsStore } from "./room-turns.ts";
import { shownRoom, shownRoomName } from "./threads.ts";
import { acceptedIn } from "./models.ts";
import { createMessageImages, ImageNotCopied, type MessageImages, shownImages } from "./message-images.ts";
import { createQuotes, type Quotes, shownQuotes } from "./quotes.ts";
import { cardMessageColumns, cardMessageOf, joinCardMessage } from "./card-messages.ts";
import { joinReminder, reminderColumns, sentReminderOf } from "./own-reminders.ts";
import { inTransaction } from "./rows.ts";
import { createUsageLimits, limitColumns, savedLimitOf, valuesOfLimit } from "./usage-limits.ts";
import { createUserCalls, type UserCalls } from "./user-calls.ts";
import type { RunEnd } from "../../core/ports/runs.ts";
import { endedState } from "./history.ts";
import { endedRunsOf, endRuns } from "./runs.ts";

type Row = Readonly<Record<string, SQLOutputValue>>;

export type Deliveries = {
  readonly laterTexts: LaterTextStore;
  readonly silences: SilenceStore;
  readonly pullRequests: PullRequestLookStore;
  readonly roomTurns: RoomTurnsStore;
  // Each run tells once, when it ends or needs the user.
  readonly tellStarters: (nowMilliseconds: number) => void;
  readonly writeAsApp: (project: number, bot: number, text: string, nowMilliseconds: number) => number;
  // Without `isTold`, who calls it tells the starters later in the same transaction.
  readonly endRun: (run: number, end: RunEnd, nowMilliseconds: number, isTold?: boolean) => void;
  readonly changeAll: (where: string, value: number, decide: Decide, nowMilliseconds: number) => readonly SavedChange[];
  readonly releasePairsOf: (bot: number, nowMilliseconds: number) => void;
  // The bots with a message that waits for this one.
  readonly tellOff: (bot: number, why: { readonly reason: AppOffReason } | { readonly author: string }, nowMilliseconds: number) => void;
  readonly rooms: RoomQueue;
  readonly userCalls: UserCalls;
  readonly queue: Omit<QueueStore, "giveUpLostStarts">;
  readonly quotes: Quotes;
  readonly images: MessageImages;
};

const helds: readonly Held[] = ["stopped", "typed text", "unconfirmed message"];
const kindsByText = new Map<string, string>(Object.entries(reasonTexts).map(([kind, text]) => [text, kind]));
const isKind = (kind: string | undefined): kind is ReasonKind => kind !== undefined && kind in reasonTexts;
const longestListed = 300;
const textOrNull = (value: SQLOutputValue | undefined) => (typeof value === "string" ? value : null);
const numberOrNull = (value: SQLOutputValue | undefined) => (typeof value === "number" ? value : null);
const known = <Value extends string>(values: readonly Value[], value: SQLOutputValue | undefined): Value | null => values.find((other) => other === value) ?? null;
const pairOf = (bot: number, other: number) => [Math.min(bot, other), Math.max(bot, other)] as const;

function reasonOf(row: Row): Reason | null {
  if (row["reason"] === null) return null;
  const kind = kindsByText.get(String(row["reason"]));
  if (!isKind(kind)) throw new Error(`The delivery ${String(row["id"])} has a reason that isn't known`);
  return { kind, detail: row["reason_detail"] === null ? null : String(row["reason_detail"]) };
}

function authorOf(row: Row): Author {
  if (row["author"] === "bot") return { kind: "bot", bot: Number(row["author_bot"]) };
  return { kind: row["author"] === "user" ? "user" : "app" };
}

function stateOf(row: Row): Pick<Sent, "delivery" | "state" | "waitCancelledAtMilliseconds"> {
  const state = known(deliveryStates, row["state"]);
  if (!state) throw new Error(`The delivery ${String(row["delivery"])} has a state that isn't known`);
  return { delivery: Number(row["delivery"]), state, ...(row["reason"] === reasonTexts.gaveUp && row["limit_of"] !== null && { waitCancelledAtMilliseconds: Number(row["ended_ms"]) }) };
}

function sentOf(row: Row): Sent {
  const author = authorOf(row);
  return {
    mark: String(row["mark"]),
    kind: row["kind"] === "message" ? "message" : "goOn",
    text: String(row["text"]),
    author: author.kind === "bot" ? { ...author, name: String(row["name"]) } : author,
    message: Number(row["message"]),
    room: row["room"] === null ? null : { id: Number(row["room"]), name: String(row["room_name"]) },
    parts: [row["command_text"], row["instructions_text"], row["notes_text"], row["cards_text"], row["quote_text"], row["images_text"]].map(textOrNull).join("") || null,
    ...sentReminderOf(row),
    ...cardMessageOf(row),
    ...stateOf(row),
  };
}

// A turn that waits for a limit, or for a try that the user asked for, is still the one of the bot when its terminal ended.
const openIn = (open: readonly Delivery[], session: number | null): Delivery | null => open.find((delivery) => delivery.session === session) ?? open.find(isWaitingAtLimit) ?? open.find(isTryAskedFor) ?? null;

export const sentQueries = {
  // The plus sign keeps the other index away: what came after a message is always little.
  afterMessage: "select id, text, created_ms from message where id > ? and +author_bot = ? and created_ms < ? and room is null order by id",
  sinceTime: "select id, text, created_ms from message where author_bot = ? and created_ms >= ? and created_ms < ? and room is null order by id",
} as const;

// What the app adds to the text is known only after the try is saved, so the transaction is taken back.
class TooLong extends Error {}

function unlessTooLong<Value>(run: () => Value): Value | null {
  try {
    return run();
  } catch (error) {
    if (error instanceof TooLong) return null;
    throw error;
  }
}

export function createDeliveries(database: DatabaseSync, rules: TeamRules, folder: string, imagesFolder = join(folder, "images")): Deliveries {
  const quotes = createQuotes(database, rules);
  const images = createMessageImages(database, imagesFolder, rules.filesSeenBy);
  const rooms = createRoomQueue(database, rules.rooms, quotes, images);
  const turns = createRoomTurnsStore(database);
  const notes = createNoteStore(database);
  const userCalls = createUserCalls(database, rules.user);
  const usageLimits = createUsageLimits(database);
  const earlyTries = createEarlyTries(database);
  const one = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).get(...values);
  const all = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).all(...values);
  const insert = (sql: string, ...values: readonly SQLInputValue[]) => Number(database.prepare(sql).run(...values).lastInsertRowid);
  const write = (sql: string, ...values: readonly SQLInputValue[]) => void database.prepare(sql).run(...values);

  function marksOf({ id, mark }: Row): readonly Mark[] {
    if (mark === null) return [];
    return all("select * from mark where delivery = ? and refused_ms is null order by place", Number(id)).map((row) => ({
      text: String(row["text"]),
      kind: row["kind"] === "message" ? "message" : "goOn",
      sendingAtMilliseconds: Number(row["sending_ms"]),
      arrivedAtMilliseconds: numberOrNull(row["arrived_ms"]),
    }));
  }

  function deliveryOf(row: Row): Delivery {
    const state = known(deliveryStates, row["state"]);
    if (!state) throw new Error(`The delivery ${String(row["id"])} has a state that isn't known`);
    const early = state === "waiting" && row["author"] === "user" ? earlyTries.of(Number(row["id"])) : null;
    return {
      id: Number(row["id"]),
      room: numberOrNull(row["room"]),
      author: authorOf(row),
      state,
      session: numberOrNull(row["session"]),
      marks: marksOf(row),
      reason: reasonOf(row),
      arrivedAtMilliseconds: numberOrNull(row["arrived_ms"]),
      endedAtMilliseconds: numberOrNull(row["ended_ms"]),
      retries: { tries: Number(row["tries"]), nextAtMilliseconds: numberOrNull(row["next_ms"]), permanentFailures: Number(row["permanent_failures"]), unknownSinceMilliseconds: numberOrNull(row["unknown_ms"]) },
      limit: savedLimitOf(row),
      ...(row["continues"] !== null && { goesFirst: true }),
      ...(early && { early }),
    };
  }

  const deliveriesWhere = (where: string, value: number) =>
    all(`select delivery.*, message.author, message.author_bot from delivery join message on message.id = delivery.message where ${where} order by delivery.id`, value).map(deliveryOf);

  function saveMarks({ id, marks }: Delivery): void {
    marks.forEach(({ text, kind, sendingAtMilliseconds, arrivedAtMilliseconds }, place) =>
      write("insert into mark (text, delivery, kind, sending_ms, arrived_ms, place) values (?, ?, ?, ?, ?, ?) on conflict (text, delivery) do update set arrived_ms = excluded.arrived_ms", text, id, kind === "message" ? kind : "go on", sendingAtMilliseconds, arrivedAtMilliseconds, place));
  }

  const projectOf = (bot: number) => Number(one("select project from bot where id = ?", bot)?.["project"]);

  function sendAsApp(project: number, bot: number, text: string, nowMilliseconds: number): { readonly message: number; readonly delivery: number } {
    const message = insert("insert into message (project, author, text, created_ms) values (?, 'app', ?, ?)", project, text, nowMilliseconds);
    return { message, delivery: insert("insert into delivery (message, project, bot) values (?, ?, ?)", message, project, bot) };
  }

  const writeAsApp = (...words: Parameters<typeof sendAsApp>): number => sendAsApp(...words).message;

  const isArchived = (bot: number) => one("select 1 from bot where id = ? and archived_ms is not null", bot) !== undefined;

  const tellBots = (bots: readonly number[], text: string, nowMilliseconds: number) => bots.filter((bot) => !isArchived(bot)).forEach((bot) => writeAsApp(projectOf(bot), bot, text, nowMilliseconds));

  function tellOff(bot: number, why: Parameters<Deliveries["tellOff"]>[1], nowMilliseconds: number): void {
    const name = String(one("select name from bot where id = ?", bot)?.["name"]);
    const text = "author" in why ? rules.textOfStop(name, why.author) : rules.textOfOff(name, why.reason);
    all(
      "select distinct sender.id, sender.project from delivery join message on message.id = delivery.message join bot as sender on sender.id = message.author_bot where delivery.bot = ?1 and delivery.state = 'waiting' and delivery.room is null and sender.id <> ?1 and sender.removed_ms is null and sender.removing_ms is null and sender.archived_ms is null order by sender.id",
      bot,
    ).forEach((sender) => writeAsApp(Number(sender["project"]), Number(sender["id"]), text, nowMilliseconds));
  }

  function saveNotice(notice: Notice, nowMilliseconds: number): void {
    const isTold = one("select 1 from notice where delivery = ? and kind = ?", notice.delivery, notice.kind) !== undefined;
    const receiver = one("select project from bot where id = ? and removed_ms is null and removing_ms is null and archived_ms is null", notice.bot);
    const about = one("select delivery.message, bot.name from delivery join bot on bot.id = delivery.bot where delivery.id = ?", notice.delivery);
    if (isTold || !receiver || !about) return;
    const project = Number(receiver["project"]);
    const message = writeAsApp(project, notice.bot, rules.textOfNotice(notice, Number(about["message"]), String(about["name"])), nowMilliseconds);
    write("insert into notice (delivery, kind, message) values (?, ?, ?)", notice.delivery, notice.kind, message);
  }

  function sendAgain(delivery: number, room: number | null): Resent {
    if (room !== null) return rooms.sendAgain(delivery, room);
    return { kind: "called", delivery: insert("insert into delivery (message, project, bot) select message, project, bot from delivery where id = ?", delivery) };
  }

  const botOf = (delivery: number) => Number(one("select bot from delivery where id = ?", delivery)?.["bot"]);
  const roomOf = (delivery: number) => numberOrNull(one("select room from delivery where id = ?", delivery)?.["room"]);

  // The result of a run comes by its own command, so its later texts are never read.
  const isOfRun = (delivery: number) => one("select 1 from delivery join message on message.id = delivery.message where delivery.id = ? and message.run is not null", delivery) !== undefined;
  const saveDirectAnswer = (delivery: number, text: string, nowMilliseconds: number) => insert("insert into message (project, author, author_bot, text, created_ms) select project, 'bot', bot, ?, ? from delivery where id = ?", text, nowMilliseconds, delivery);

  function save(before: Delivery, asked: Change, nowMilliseconds: number): SavedChange {
    const room = roomOf(before.id);
    const change = room === null ? asked : rooms.settled(before, asked, room, nowMilliseconds);
    const { delivery, answer, works = [], holds, sendsAgain, notice } = change;
    const inRoom = room !== null && before.state !== "finished" && delivery.state === "finished" ? rooms.answer(delivery.id, room, answer ?? "", nowMilliseconds) : null;
    const reason = inRoom ? inRoom.because : delivery.reason;
    const { id, state, session, marks, arrivedAtMilliseconds, endedAtMilliseconds, retries } = delivery;
    const mark = marks.at(-1);
    saveMarks(delivery);
    write(
      `update delivery set state = ?, session = ?, mark = ?, sending_ms = ?, reason = ?, reason_detail = ?, arrived_ms = ?, ended_ms = ?, tries = ?, next_ms = ?, permanent_failures = ?, unknown_ms = ?, ${limitColumns} where id = ?`,
      state, session, mark?.text ?? null, mark?.sendingAtMilliseconds ?? null, reason && reasonTexts[reason.kind], reason?.detail ?? null, arrivedAtMilliseconds, endedAtMilliseconds, retries.tries, retries.nextAtMilliseconds, retries.permanentFailures, retries.unknownSinceMilliseconds, ...valuesOfLimit(delivery), id,
    );
    before.marks.filter(({ text }) => !marks.some((other) => other.text === text)).forEach(({ text }) => write("update mark set refused_ms = ? where text = ?", nowMilliseconds, text));
    if (before.state === "arrived" && state === "unconfirmed") write("update mark set notes = null, instructions_hash = null, command_in = null, has_first_message = null where delivery = ?", id);
    if (inRoom) write("update delivery set answer = ? where id = ?", inRoom.message, id);
    if (inRoom?.message) saveLeftWorks(database, { message: inRoom.message, delivery: id, works });
    if (inRoom?.told) tellBots(inRoom.told.bots, inRoom.told.text, nowMilliseconds);
    const hasEntered = room === null && state === "finished" && laterTexts.enter(id, { text: answer ?? "", works }, nowMilliseconds);
    if (answer !== null && room === null && !hasEntered) {
      const message = saveDirectAnswer(id, answer, nowMilliseconds);
      write("update delivery set answer = ? where id = ?", message, id);
      if (!isOfRun(id)) saveLeftWorks(database, { message, delivery: id, works });
    }
    if (answer !== null && !hasEntered && (room === null || inRoom?.message)) userCalls.save(botOf(id), answer, { delivery: id }, nowMilliseconds);
    if (holds) write("update session set held = ? where id = ? and ended_ms is null", holds, session);
    if (before.early) earlyTries.end(before.early.mark, "bot removed", nowMilliseconds);
    if (room !== null) rooms.follow(before, change, room);
    if (notice && room === null) saveNotice(notice, nowMilliseconds);
    if (state !== "waiting" && state !== "sending") endLongWait(id, nowMilliseconds);
    if (state !== before.state) endRunOf(delivery, nowMilliseconds);
    if (delivery.limit && delivery.limit.refusedAtMilliseconds !== before.limit?.refusedAtMilliseconds && usageLimits.refused(botOf(id), delivery.limit)) changeAll("delivery.id = ?", id, rules.limitEnded, nowMilliseconds);
    const freed = state === "finished" && before.state !== "finished" ? freedBy(before, nowMilliseconds) : [];
    const resent = sendsAgain ? sendAgain(id, room) : null;
    if (resent?.kind === "called") laterTexts.moveGoOn(id, resent.delivery);
    if (endedAtMilliseconds !== null) laterTexts.endGoOn(id, nowMilliseconds);
    followEntered(delivery, nowMilliseconds);
    return { ...change, resent, freed };
  }

  // It has no answer, notice or card of its own, so nothing else follows this change.
  function saveEarly({ id, early }: Delivery, { delivery, outcome }: EarlyStep, nowMilliseconds: number): void {
    if (!early) return;
    if (delivery.early) return earlyTries.saveEntered(delivery.early);
    const { state, session, marks, reason, arrivedAtMilliseconds, endedAtMilliseconds, retries } = delivery;
    const mark = marks.at(-1);
    saveMarks(delivery);
    if (!mark) write("update mark set refused_ms = ? where text = ?", nowMilliseconds, early.mark);
    write(
      "update delivery set state = ?, session = ?, mark = ?, sending_ms = ?, reason = ?, reason_detail = ?, arrived_ms = ?, ended_ms = ?, next_ms = ? where id = ?",
      state, session, mark?.text ?? null, mark?.sendingAtMilliseconds ?? null, reason && reasonTexts[reason.kind], reason?.detail ?? null, arrivedAtMilliseconds, endedAtMilliseconds, retries.nextAtMilliseconds, id,
    );
    if (outcome) earlyTries.end(early.mark, outcome, nowMilliseconds);
    if (state !== "waiting") endLongWait(id, nowMilliseconds);
    if (endedAtMilliseconds !== null) laterTexts.endGoOn(id, nowMilliseconds);
  }

  function followEntered(joined: Delivery, nowMilliseconds: number): void {
    const entered = joined.endedAtMilliseconds !== null || joined.state === "sending" ? earlyTries.enteredWith(joined.id) : null;
    const delivery = entered && deliveriesWhere("delivery.id = ?", entered.delivery)[0];
    if (!entered || !delivery) return;
    const step = rules.early.afterJoined(delivery, joined, entered.isInConversation, nowMilliseconds);
    if (step) saveEarly(delivery, step, nowMilliseconds);
  }

  function earlyChoice(bot: number, choose: ChooseEarly, longest: number, nowMilliseconds: number) {
    if (isChangingModel(bot) || earlyTries.openOf(bot)) return null;
    const choice = choose(lineOf(bot, nowMilliseconds));
    const session = choice?.joined.session ?? null;
    if (!choice || session === null || earlyTries.isClosed(session) || !earlyTries.canEnter(choice.delivery.id, longest)) return null;
    return { ...choice, session };
  }

  function changeEarly(bot: number, decide: DecideEarly, nowMilliseconds: number): EarlyStep | null {
    const open = earlyTries.openOf(bot);
    const [delivery] = open ? deliveriesWhere("delivery.id = ?", open.delivery) : [];
    const [joined] = open ? deliveriesWhere("delivery.id = ?", open.joined) : [];
    const step = delivery && joined ? decide(delivery, joined, nowMilliseconds) : null;
    if (delivery && step) saveEarly(delivery, step, nowMilliseconds);
    return step;
  }

  function freedBy(finished: Delivery, nowMilliseconds: number): readonly number[] {
    const bot = botOf(finished.id);
    const limit = usageLimits.of(bot);
    if (!limit || !rules.endsLimit(finished, limit, nowMilliseconds)) return [];
    const bots = usageLimits.ended(bot, nowMilliseconds);
    bots.forEach((other) => changeAll("delivery.bot = ? and delivery.state = 'arrived' and delivery.limit_of is not null", other, rules.limitEnded, nowMilliseconds));
    return bots;
  }

  const isOfEndedRun = (delivery: number) => one("select 1 from delivery join message on message.id = delivery.message join card_run on card_run.id = message.run where delivery.id = ? and card_run.ended_ms is not null", delivery) !== undefined;

  function endRunOf(delivery: Delivery, nowMilliseconds: number): void {
    const end = rules.runs.endAfter({ delivery });
    if (!end) return;
    all("select message.run from delivery join message on message.id = delivery.message where delivery.id = ?1 and message.run is not null union select id from card_run where answered_in = ?1 and state = 'open'", delivery.id)
      .forEach(({ run }) => endRun(Number(run), end, nowMilliseconds));
  }

  function tellStarters(nowMilliseconds: number): void {
    all(
      `select card_run.id, card_run.card, card_run.project, card_run.started_by, ${endedState} as state, card_run.reason, case card_run.is_wait when 1 then card_run.result_text end as waits_for,
        (select waited.number from card_run as next join card_result on card_result.run = next.continues and card_result.outcome = 'counted' join card as waited on waited.id = card_result.waits_for where next.continues = card_run.id) as goes_on_after, project.card_prefix, card.number, card.removed_ms, bot.name
      from card_run join bot as starter on starter.id = card_run.started_by join bot on bot.id = card_run.bot join card on card.id = card_run.card join project on project.id = card_run.project
      where card_run.started_by <> card_run.bot and card_run.starter_told_ms is null and (card_run.ended_ms is not null or card_run.state = 'needs user') and starter.removed_ms is null and starter.removing_ms is null and starter.archived_ms is null order by card_run.id`,
    ).forEach((row) => {
      const end = { key: `${row["card_prefix"]}-${row["number"]}`, isRemoved: row["removed_ms"] !== null, bot: String(row["name"]), state: String(row["state"]), reason: textOrNull(row["reason"]), waitsFor: textOrNull(row["waits_for"]), goesOnAfter: row["goes_on_after"] === null ? null : `${row["card_prefix"]}-${row["goes_on_after"]}`, endedRuns: endedRunsOf(database, Number(row["card"])) };
      writeAsApp(Number(row["project"]), Number(row["started_by"]), rules.textOfStartEnd(end, folder), nowMilliseconds);
      write("update card_run set starter_told_ms = ? where id = ?", nowMilliseconds, Number(row["id"]));
    });
  }

  function endRun(run: number, end: RunEnd, nowMilliseconds: number, isTold = true): void {
    endRuns(database, "run", run, end, nowMilliseconds);
    const isTakenBack = end === runStartTakenBack;
    changeAll("delivery.state = 'waiting' and message.run = ?", run, isTakenBack ? rules.startTakenBack : rules.cancelledByUser, nowMilliseconds);
    if (isTold) tellStarters(nowMilliseconds);
  }

  function endLongWait(delivery: number, nowMilliseconds: number): void {
    const notice = numberOrNull(one("select stuck_notice from delivery where id = ?", delivery)?.["stuck_notice"]);
    write("update delivery set stuck_ms = null where id = ? and stuck_ms is not null", delivery);
    if (notice === null || one("select 1 from delivery where stuck_notice = ? and state in ('waiting', 'sending')", notice)) return;
    changeAll("delivery.message = ?", notice, rules.waitEnded, nowMilliseconds);
  }

  function saveLongWait({ bot, deliveries, text }: LongWaitChanges["notices"][number], nowMilliseconds: number): void {
    const receiver = one("select project from bot where id = ? and removed_ms is null and removing_ms is null and archived_ms is null", bot);
    if (!receiver) return;
    const message = writeAsApp(Number(receiver["project"]), bot, text, nowMilliseconds);
    deliveries.forEach((delivery) => write("update delivery set stuck_notice = ? where id = ?", message, delivery));
  }

  function changeAll(where: string, value: number, decide: Decide, nowMilliseconds: number): readonly SavedChange[] {
    return deliveriesWhere(where, value).flatMap((found) => {
      // The change of the turn that it entered can have ended it just before.
      const delivery = found.early ? deliveriesWhere("delivery.id = ?", found.id)[0] : found;
      if (!delivery || (found.early && !delivery.early)) return [];
      const change = decide(delivery, nowMilliseconds);
      return change && !((change.sendsAgain || change.triesAgain) && isOfEndedRun(delivery.id)) ? [save(delivery, change, nowMilliseconds)] : [];
    });
  }

  const laterLimits = createLaterLimits(database, (id) => deliveriesWhere("delivery.id = ?", id)[0]);

  const laterTexts = createLaterTextStore(database, {
    rooms, userCalls, rules: rules.later, tellBots, saveDirectAnswer,
    refused: usageLimits.refused,
    limitOf: usageLimits.of,
    refusedLater: laterLimits.refused,
    askToGoOn: (bot, text, nowMilliseconds) => sendAsApp(projectOf(bot), bot, text, nowMilliseconds).delivery,
    cancelGoOn: (delivery, nowMilliseconds) => void changeAll("delivery.id = ?", delivery, rules.notNeeded, nowMilliseconds),
  });

  function receiversOf(messages: readonly number[]): ReadonlyMap<number, SentByBot["to"]> {
    const deliveries = Map.groupBy(
      all(
        "select delivery.id as delivery, delivery.message, delivery.bot, delivery.state, delivery.reason, delivery.reason_detail, delivery.limit_of, delivery.ended_ms, bot.name from delivery join bot on bot.id = delivery.bot where delivery.message in (select value from json_each(?)) and delivery.room is null order by delivery.id",
        JSON.stringify(messages),
      ),
      (row) => Number(row["message"]),
    );
    return new Map([...deliveries].map(([message, rows]) => {
      // One that was sent again keeps its place, with its last delivery.
      const last = new Map(rows.map((row) => [Number(row["bot"]), row]));
      return [message, [...last].map(([bot, row]) => ({ bot, name: String(row["name"]), ...stateOf(row), reason: [row["reason"], row["reason_detail"]].map(textOrNull).filter(Boolean).join(": ") || null }))];
    }));
  }

  function sentBy(bot: number, conversation: string, { since, beforeMilliseconds }: SentStretch): readonly SentByBot[] {
    const before = beforeMilliseconds ?? Number.MAX_SAFE_INTEGER;
    const messages = "message" in since
      ? all(sentQueries.afterMessage, since.message, bot, before)
      : all(sentQueries.sinceTime, bot, since.atMilliseconds, before);
    if (!messages.length) return [];
    const receivers = receiversOf(messages.map(({ id }) => Number(id)));
    const sessions = all("select opened_ms, ended_ms, conversation from session where bot = ? and ended_ms is not opened_ms and (ended_ms is null or ended_ms >= ?)", bot, Number(messages[0]?.["created_ms"]));
    // The session of an import ends when it opens and has no conversation, so it says nothing about what the bot sent.
    function isOfAnother(at: number): boolean {
      const open = sessions.filter((session) => Number(session["opened_ms"]) <= at && (session["ended_ms"] === null || at <= Number(session["ended_ms"])));
      return open.length > 0 && !open.some((session) => session["conversation"] === conversation);
    }
    // An answer to a message is saved as a message too, and has no delivery.
    return messages.flatMap((row) => {
      const to = isOfAnother(Number(row["created_ms"])) ? undefined : receivers.get(Number(row["id"]));
      return to ? [{ message: Number(row["id"]), text: String(row["text"]), atMilliseconds: Number(row["created_ms"]), to }] : [];
    });
  }

  function pairWith(bot: number, other: number, nowMilliseconds: number): Pair {
    const sent = all(
      "select mark.sending_ms from mark join delivery on delivery.id = mark.delivery join message on message.id = delivery.message where mark.kind = 'message' and mark.refused_ms is null and mark.sending_ms > ?1 and ((message.author_bot = ?2 and delivery.bot = ?3) or (message.author_bot = ?3 and delivery.bot = ?2) or exists (select 1 from mention join message as call on call.id = mention.message where mention.carried_by = delivery.id and ((call.author_bot = ?2 and delivery.bot = ?3) or (call.author_bot = ?3 and delivery.bot = ?2))))",
      nowMilliseconds - rules.pairWindowMilliseconds, bot, other,
    );
    const hold = one("select held_ms, released_ms from pair_hold where first_bot = ? and second_bot = ? order by id desc limit 1", ...pairOf(bot, other));
    return {
      sentAtMilliseconds: sent.map((row) => Number(row["sending_ms"])),
      hold: hold ? { heldAtMilliseconds: Number(hold["held_ms"]), releasedAtMilliseconds: numberOrNull(hold["released_ms"]) } : null,
    };
  }

  const openOf = (bot: number) => deliveriesWhere("delivery.bot = ? and delivery.ended_ms is null and delivery.state <> 'waiting'", bot);

  function modelChangeOf(bot: number): Line["modelChange"] {
    const row = one("select state, accepts, works, asked_ms from model_change where bot = ? and ended_ms is null", bot);
    if (!row) return null;
    return row["state"] === "waiting" ? { kind: "waiting", accepts: acceptedIn(row), askedAtMilliseconds: Number(row["asked_ms"]) } : { kind: "changing" };
  }

  function lineOf(bot: number, nowMilliseconds: number): Line {
    const row = one("select is_on, removing_ms, went_on_ms from bot where id = ? and removed_ms is null", bot);
    const session = one("select id, held from session where bot = ? and ended_ms is null", bot);
    const waiting = deliveriesWhere("delivery.bot = ? and delivery.state = 'waiting'", bot);
    const roomLines = [...new Set(waiting.flatMap(({ room }) => (room === null ? [] : [room])))].map(turns.roomLine);
    const callers = roomLines.flatMap(({ called }) => called.filter((other) => other.bot === bot).flatMap(({ calls }) => calls));
    const limit = usageLimits.of(bot);
    const authors = [...new Set([...waiting, ...callers].flatMap(({ author }) => (author.kind === "bot" ? [author.bot] : [])))];
    return {
      isPaused: one("select 1 from team where paused_ms is not null") !== undefined,
      isBotOn: row?.["is_on"] === 1 && row["removing_ms"] === null,
      session: session ? { id: Number(session["id"]), held: known(helds, session["held"]) } : null,
      open: openIn(openOf(bot), numberOrNull(session?.["id"])),
      waiting,
      lastTurns: all("select state, ended_ms from delivery where bot = ? and ended_ms is not null and state <> 'cancelled' and not exists (select 1 from early_try where early_try.delivery = delivery.id and early_try.outcome = 'entered') order by ended_ms desc, id desc limit 2", bot).map((turn) => ({ hasFailed: turn["state"] === "failed", endedAtMilliseconds: Number(turn["ended_ms"]) })),
      wentOnAtMilliseconds: numberOrNull(row?.["went_on_ms"]),
      pairs: new Map(authors.map((author) => [author, pairWith(bot, author, nowMilliseconds)])),
      rooms: roomLines,
      countingSinceMilliseconds: turns.countingSince(),
      limit,
      wasHeldByLimit: usageLimits.wasHeld(bot, limit),
      modelChange: modelChangeOf(bot),
    };
  }

  function changedNotes(session: number): { readonly number: number; readonly part: string } | null {
    const row = one("with asked (project) as (select bot.project from session join bot on bot.id = session.bot where session.id = ?) select (select count(*) from note where project = asked.project) + (select count(*) from note_change where project = asked.project) as number, (select count(*) from note where project = asked.project and removed_ms is null) as active from asked", session);
    const sentIn = (where: string) => {
      const sent = one(`select count(*) as count, max(case when mark.arrived_ms is not null then mark.notes end) as received from mark join delivery on delivery.id = mark.delivery where delivery.session in (select id from session where ${where}) and mark.notes_text is not null and mark.refused_ms is null`, session);
      return { isAny: Number(sent?.["count"]) > 0, received: numberOrNull(sent?.["received"]) };
    };
    const [number, active] = [Number(row?.["number"]), Number(row?.["active"])];
    if (sentIn("id = ?").received === number) return null;
    const inConversation = sentIn("(bot, conversation) = (select bot, conversation from session where id = ?)");
    if (active === 0 && (!inConversation.isAny || inConversation.received === number)) return null;
    const listed = notes.list({ kind: "session", session }, null, rules.notes.mostRead);
    return listed.kind === "notes" ? { number, part: rules.notes.partOf(listed.notes, active, folder) } : null;
  }

  function noticeOfInstructions(session: number, read: string | null): string | null {
    if (read === null) return null;
    const row = one("select bot.folder, session.instructions_hash from session join bot on bot.id = session.bot where session.id = ?", session);
    const last = one(
      "select case when mark.arrived_ms is not null then mark.instructions_hash end as told from mark join delivery on delivery.id = mark.delivery where delivery.session = ? and mark.instructions_text is not null and mark.refused_ms is null order by mark.sending_ms desc, delivery.id desc limit 1",
      session,
    );
    const atStart = textOrNull(row?.["instructions_hash"]);
    if (atStart === null) write("update session set instructions_hash = ? where id = ?", read, session);
    return (last ? last["told"] : (atStart ?? read)) === read ? null : rules.instructionsPartOf(String(row?.["folder"]));
  }

  // A conversation from before keeps the text that it began with, or none, until it is summarized. So the present one goes once in a message.
  function commandFor(session: number): { readonly part: string; readonly conversation: string } | null {
    const row = one("select conversation, command_text from session where id = ? and conversation is not null and command_text is not null", session);
    if (!row) return null;
    const [conversation, text] = [String(row["conversation"]), String(row["command_text"])];
    const part = rules.commandPartOf(text);
    const last = one("select case when mark.arrived_ms is not null then mark.command_text end as told from mark join delivery on delivery.id = mark.delivery where mark.command_in = ? and mark.refused_ms is null order by mark.sending_ms desc, delivery.id desc limit 1", conversation);
    const isKnown = last ? last["told"] === part : one("select 1 from session where began = ? and command_text = ?", conversation, text) !== undefined;
    return isKnown ? null : { part, conversation };
  }

  function cardsIn(asked: readonly string[], session: number): string | null {
    const project = one("select project.id, project.card_prefix from session join bot on bot.id = session.bot join project on project.id = bot.project where session.id = ?", session);
    const cardPrefix = String(project?.["card_prefix"]);
    const cards = rules.cards.namedIn(asked, cardPrefix).flatMap((number) => {
      const card = one("select title from card where project = ? and number = ? and removed_ms is null", Number(project?.["id"]), number);
      return card ? [{ number, title: String(card["title"]) }] : [];
    });
    return cards.length ? rules.cards.partOf(cards, cardPrefix) : null;
  }

  // The space goes first to what no later delivery brings again. The order in the text is another one.
  function withParts({ text, asked }: Written, mark: string, session: number, instructions: string | null): string {
    const fitting = (part: string | null, others: string) => (part !== null && rules.withPart(text, part + others) !== null ? part : null);
    const told = commandFor(session);
    const command = fitting(told?.part ?? null, "");
    if (told && command !== null) write("update mark set command_text = ?, command_in = ? where text = ?", command, told.conversation, mark);
    const notice = fitting(noticeOfInstructions(session, instructions), command ?? "");
    if (notice !== null) write("update mark set instructions_hash = ?, instructions_text = ? where text = ?", instructions, notice, mark);
    const cards = fitting(cardsIn(asked, session), `${command ?? ""}${notice ?? ""}`);
    if (cards !== null) write("update mark set cards_text = ? where text = ?", cards, mark);
    const changed = changedNotes(session);
    const listed = fitting(changed?.part ?? null, `${command ?? ""}${notice ?? ""}${cards ?? ""}`);
    if (changed && listed !== null) write("update mark set notes = ?, notes_text = ? where text = ?", changed.number, listed, mark);
    const parts = `${command ?? ""}${notice ?? ""}${listed ?? ""}${cards ?? ""}`;
    return (parts && rules.withPart(text, parts)) || text;
  }

  function letterOf(delivery: Delivery, instructions: string | null): Letter {
    const row = one("select message.id, message.text, message.author, message.run, delivery.bot, bot.name from delivery join message on message.id = delivery.message left join bot on bot.id = message.author_bot where delivery.id = ?", delivery.id);
    const { text: mark = "", kind = "message" } = delivery.marks.at(-1) ?? {};
    const room = roomOf(delivery.id);
    const textOfDirect = (): Written => {
      const placed = images.place(Number(row?.["id"]), Number(row?.["bot"]), Number(delivery.session));
      const ofImages = placed.length ? rules.imagesPartOf(placed) : null;
      if (ofImages !== null) write("update mark set images_text = ? where text = ?", ofImages, mark);
      const quote = quotes.partFor(Number(row?.["id"]), ofImages ?? "");
      if (quote !== null) write("update mark set quote_text = ? where text = ?", quote, mark);
      const asked = String(row?.["text"]);
      return { text: rules.textToSend(asked, { mark, from: String(row?.["name"] ?? row?.["author"]), quote, images: ofImages }), asked: row?.["run"] === null ? [asked] : [] };
    };
    const textOfMessage = () => (room === null ? textOfDirect() : rooms.textFor(delivery.id, room, mark));
    const text = kind === "goOn" ? rules.textToGoOn(mark) : withParts(textOfMessage(), mark, Number(delivery.session), instructions);
    return { delivery, message: Number(row?.["id"]), text };
  }

  const letBoxGo = (session: number) => write("update session set held = null where id = ?", session);

  function settleStops(session: number): void {
    write("update delivery set inbox_done_ms = ended_ms where session = ? and state = 'interrupted' and reason in (?, ?) and inbox_done_ms is null", session, ...stopTexts);
  }

  function claim(bot: number, { claimed, holdsPairsWith, passes, startsCount, releasesBox }: Choice, line: Line, instructions: string | null, nowMilliseconds: number): Letter | null {
    holdsPairsWith.forEach((other) => write("insert into pair_hold (first_bot, second_bot, held_ms) values (?, ?, ?)", ...pairOf(bot, other), nowMilliseconds));
    if (startsCount) write("update team set counting_since_ms = ? where counting_since_ms is null", nowMilliseconds);
    passes.forEach((delivery) => rooms.pass(delivery, nowMilliseconds));
    const before = [line.open, ...line.waiting].find((delivery) => delivery?.id === claimed?.delivery.id);
    if (!claimed || !before) return null;
    save(before, claimed, nowMilliseconds);
    if (releasesBox) {
      letBoxGo(Number(claimed.delivery.session));
      write("update mark set released_box = 'seen empty after a stop' where text = ?", claimed.delivery.marks.at(-1)?.text ?? "");
    }
    // After a pause or a sleep, the times of many bots are over together. So each one that goes on moves the others.
    write("update delivery set next_ms = max(coalesce(next_ms, 0), ?1) where continues is not null and state = 'waiting' and exists (select 1 from delivery as sent where sent.id = ?2 and sent.continues is not null)", nowMilliseconds + rules.goOnSpaceMilliseconds, before.id);
    if (before.limit || line.wasHeldByLimit) usageLimits.woke(bot, nowMilliseconds);
    try {
      return letterOf(claimed.delivery, instructions);
    } catch (error) {
      if (!(error instanceof ImageNotCopied)) throw error;
      return { delivery: claimed.delivery, message: 0, text: "", problem: { reason: "imageNotCopied", error: error.cause } };
    }
  }

  function refusalOfImages({ images: given = [], files = [], seenBy = [], filesSeenBy = [], limitsOfAgents = {} }: NewImages, bots: readonly number[]): ImagesRefusal | null {
    const ofFiles = images.filesRefusalOf(bots, { files, filesSeenBy });
    if (ofFiles) return ofFiles;
    const isFile = files.length === given.length ? ({ isFile: true } as const) : {};
    const blind = images.blind(bots, seenBy);
    if (blind.length) return { kind: "imagesNotSeen", because: "agent", ...isFile, bots: blind };
    const waiting = images.waitingForRule(bots, seenBy);
    return waiting.length ? { kind: "imagesNotSeen", because: "offAndOn", ...isFile, bots: waiting } : (images.refusalOf(given, files) ?? images.beyondLimits(bots, given, limitsOfAgents));
  }

  const isChangingModel = (bot: number) => one("select 1 from model_change where bot = ? and state in ('asking', 'closing', 'opening')", bot) !== undefined;

  const releasePairsOf = (bot: number, nowMilliseconds: number) => write("update pair_hold set released_ms = ?1 where released_ms is null and ?2 in (first_bot, second_bot)", nowMilliseconds, bot);

  return {
    endRun,
    tellStarters,
    laterTexts,
    silences: createSilenceStore(database, { tellBots }),
    pullRequests: createPullRequestLookStore(database, {
      tell: (bot, text, nowMilliseconds) => sendAsApp(projectOf(bot), bot, text, nowMilliseconds).delivery,
      takeBack: (delivery, nowMilliseconds) => void changeAll("delivery.id = ?", delivery, rules.pullRequestChanged, nowMilliseconds),
    }),
    changeAll,
    releasePairsOf,
    tellOff,
    writeAsApp,
    rooms,
    roomTurns: {
      ...turns,
      beginCount: (nowMilliseconds) => write("update team set counting_since_ms = ?", nowMilliseconds),
      savePasses: (passes, nowMilliseconds) => inTransaction(database, () => passes.forEach((delivery) => rooms.pass(delivery, nowMilliseconds))),
    },
    userCalls,
    quotes,
    images,
    queue: {
      laterMarks: (bot, mark, marks) =>
        all(
          "select mark.text from mark join delivery on delivery.id = mark.delivery where delivery.bot = ?1 and mark.text <> ?2 and mark.text in (select value from json_each(?3)) and mark.sending_ms >= coalesce((select sending_ms from mark where text = ?2), 0)",
          bot, mark, JSON.stringify(marks),
        ).map(({ text }) => String(text)),

      sentWith: (bot, marks) =>
        all(
          `select mark.text as mark, mark.kind, mark.command_text, mark.instructions_text, mark.notes_text, mark.cards_text, mark.quote_text, mark.images_text, delivery.id as delivery, delivery.state, delivery.reason, delivery.limit_of, delivery.ended_ms, message.id as message, message.text, message.author, message.author_bot, bot.name, ${reminderColumns}, ${cardMessageColumns}, ${shownRoom} as room, ${shownRoomName} as room_name from mark join delivery on delivery.id = mark.delivery join message on message.id = delivery.message left join bot on bot.id = message.author_bot left join room on room.id = delivery.room ${joinReminder} ${joinCardMessage} where delivery.bot = ? and mark.text in (select value from json_each(?))`,
          bot, JSON.stringify(marks),
        ).map(sentOf),

      sentBy,

      sentStates: (bot, messages) => {
        const own = all("select id from message where id in (select value from json_each(?)) and author_bot = ? and room is null order by id", JSON.stringify(messages), bot).map(({ id }) => Number(id));
        return [...receiversOf(own)].map(([message, to]) => ({ message, to }));
      },

      lastMessage: () => Number(one("select coalesce(max(id), 0) as last from message")?.["last"]),

      lastMessageBefore: (bot, atMilliseconds) => Number(one("select id from message where author_bot = ? and created_ms < ? order by created_ms desc, id desc limit 1", bot, atMilliseconds)?.["id"] ?? 0),

      placeOf: (bot, target) => {
        if ("message" in target) {
          const sent = one("select created_ms from message where id = ? and author_bot = ? and room is null", target.message, bot);
          return sent ? { atMilliseconds: Number(sent["created_ms"]), mark: null, answer: null } : null;
        }
        const row = one(
          "select mark.text as mark, coalesce(mark.arrived_ms, mark.sending_ms) as at, delivery.sending_ms, message.id as answer, message.text, message.created_ms from delivery join mark on mark.delivery = delivery.id and mark.kind = 'message' and mark.refused_ms is null left join message on message.id = delivery.answer where delivery.id = ? and delivery.bot = ? order by mark.arrived_ms is null, mark.sending_ms limit 1",
          target.delivery, bot,
        );
        if (!row) return null;
        const answer = target.what === "answer" && row["answer"] !== null
          ? { message: Number(row["answer"]), text: String(row["text"]), sentAtMilliseconds: Number(row["sending_ms"]), savedAtMilliseconds: Number(row["created_ms"]) }
          : null;
        return { atMilliseconds: answer?.savedAtMilliseconds ?? Number(row["at"]), mark: String(row["mark"]), answer };
      },

      answersOf: (bot, { from, to }) =>
        all(
          `select message.id, message.text, delivery.sending_ms, message.created_ms from delivery join message on message.id = delivery.answer where delivery.bot = ?1 and delivery.room is null and delivery.ended_ms >= ?2 and delivery.sending_ms <= ?3
          union all select message.id, message.text, first.created_ms, message.created_ms from later_answer join delivery on delivery.id = later_answer.delivery join message on message.id = later_answer.message join message as first on first.id = later_answer.continues
            where delivery.bot = ?1 and delivery.room is null and message.created_ms >= ?2 and first.created_ms <= ?3
          order by 1`,
          bot, from, to,
        )
          .map((row) => ({ message: Number(row["id"]), text: String(row["text"]), sentAtMilliseconds: Number(row["sending_ms"]), savedAtMilliseconds: Number(row["created_ms"]) })),

      quotesOf: (messages) => shownQuotes(database, messages),

      imagesOf: (messages) => shownImages(database, messages),

      openOf,

      cancelledInDoubt: (bot) => deliveriesWhere("delivery.bot = ? and delivery.state = 'cancelled' and exists (select 1 from session where session.id = delivery.session and session.ended_ms is null) and exists (select 1 from mark where mark.delivery = delivery.id and mark.refused_ms is null and mark.arrived_ms is null)", bot),

      hasWaitingModel: (bot) => modelChangeOf(bot)?.kind === "waiting",

      hasWaiting: (bot) => one("select 1 from delivery where bot = ? and ended_ms is null and state = 'waiting'", bot) !== undefined,

      claim: (bot, choose, nowMilliseconds, instructions = null) =>
        inTransaction(database, () => {
          if (isChangingModel(bot)) return null;
          rooms.undeliverableOf(bot).forEach(({ delivery, because }) => changeAll("delivery.id = ?", delivery, rules.rooms.closed(because), nowMilliseconds));
          laterTexts.cancelOfOldConversation(bot, nowMilliseconds);
          const line = lineOf(bot, nowMilliseconds);
          const letter = claim(bot, choose(line), line, instructions, nowMilliseconds);
          if (letter) laterLimits.received(bot);
          return letter;
        }),

      change: (delivery, decide, nowMilliseconds, decideEarly) =>
        inTransaction(database, () => {
          const isJoined = decideEarly !== undefined && earlyTries.openOf(botOf(delivery))?.joined === delivery;
          const change = changeAll("delivery.id = ?", delivery, decide, nowMilliseconds)[0] ?? null;
          // Only now, because a message that began the next turn needs the place of this one.
          if (isJoined) changeEarly(botOf(delivery), decideEarly, nowMilliseconds);
          return change;
        }),

      sendsDuringWork: (bot) => one("select 1 from bot join project on project.id = bot.project where bot.id = ? and project.sends_during_work = 1", bot) !== undefined,

      canGoEarly: (bot, choose, longest, nowMilliseconds) => earlyChoice(bot, choose, longest, nowMilliseconds)?.joined ?? null,

      openEarly: (bot, mark, choose, nowMilliseconds, instructions = null, longest = Infinity) =>
        unlessTooLong(() => inTransaction(database, () => {
          const choice = earlyChoice(bot, choose, longest, nowMilliseconds);
          if (!choice) return null;
          const { delivery, joined, session } = choice;
          earlyTries.open(delivery.id, bot, { mark, session, joined: joined.id, sendingAtMilliseconds: nowMilliseconds });
          write("update delivery set reason = null, reason_detail = null, next_ms = null where id = ?", delivery.id);
          const letter = letterOf({ ...delivery, session, marks: [{ text: mark, kind: "message", sendingAtMilliseconds: nowMilliseconds, arrivedAtMilliseconds: null }] }, instructions);
          if (letter.text.length > longest) throw new TooLong();
          return letter;
        })),

      changeEarly: (bot, decide, nowMilliseconds) => inTransaction(database, () => changeEarly(bot, decide, nowMilliseconds)),

      isEarlyClosed: (bot) => {
        const session = one("select id from session where bot = ? and ended_ms is null", bot);
        return session !== undefined && earlyTries.isClosed(Number(session["id"]));
      },

      busy: () => all("select distinct bot from delivery where ended_ms is null order by bot").map((row) => Number(row["bot"])),

      limits: usageLimits.all,

      atLimit: () => [
        ...all("select id, bot, exists (select 1 from session where session.id = delivery.session and held is not null) or exists (select 1 from delivery as other where other.bot = delivery.bot and other.id <> delivery.id and other.ended_ms is null and other.state <> 'waiting') as is_held from delivery where ended_ms is null and state = 'arrived' and limit_of is not null and next_ms is not null order by bot").flatMap((row) =>
          deliveriesWhere("delivery.id = ?", Number(row["id"])).map((delivery) => ({ bot: Number(row["bot"]), delivery, isHeld: row["is_held"] === 1 })),
        ),
        ...laterLimits.all(),
      ],

      changeLater: (bot, decide) =>
        inTransaction(database, () => {
          const later = laterLimits.of(bot);
          const delivery = later && decide(later.delivery);
          if (delivery) laterLimits.save(bot, delivery);
        }),

      askToClose: (bot, choose, nowMilliseconds) =>
        inTransaction(database, () => {
          if (isChangingModel(bot)) return false;
          const [open, other] = openOf(bot);
          const later = open ? null : laterLimits.of(bot);
          if (other || later?.isHeld) return false;
          const line = lineOf(bot, nowMilliseconds);
          const change = choose(later ? { ...line, open: later.delivery } : line);
          if (!change || change.delivery.id !== (open ?? later?.delivery)?.id) return false;
          if (open) save(open, change, nowMilliseconds);
          if (later) laterLimits.save(bot, change.delivery);
          usageLimits.woke(bot, nowMilliseconds);
          return true;
        }),

      canGoOn: (delivery) => {
        const room = roomOf(delivery);
        return room === null || rooms.membersOf(room).some(({ bot }) => bot === botOf(delivery));
      },

      botOf: (delivery) => numberOrNull(one("select bot from delivery where id = ?", delivery)?.["bot"]),

      waitingAfter: (delivery) =>
        all("select delivery.id, delivery.bot, message.author from delivery join message on message.id = delivery.message where delivery.id > ? and delivery.ended_ms is null order by delivery.id", delivery)
          .map((row) => ({ delivery: Number(row["id"]), bot: Number(row["bot"]), isFromUser: row["author"] === "user" })),

      line: lineOf,

      longWaits: (bot) =>
        all("select delivery.id, delivery.message, delivery.stuck_ms, delivery.stuck_notice, message.author_bot from delivery join message on message.id = delivery.message where delivery.bot = ? and delivery.ended_ms is null and delivery.state in ('waiting', 'sending') and delivery.room is null order by delivery.id", bot)
          .map((row) => ({ delivery: Number(row["id"]), message: Number(row["message"]), author: numberOrNull(row["author_bot"]), sinceMilliseconds: numberOrNull(row["stuck_ms"]), isTold: row["stuck_notice"] !== null })),

      saveLongWaits: ({ since, notices }, nowMilliseconds) =>
        inTransaction(database, () => {
          since.forEach(({ delivery, sinceMilliseconds }) => write("update delivery set stuck_ms = ? where id = ?", sinceMilliseconds, delivery));
          notices.forEach((notice) => saveLongWait(notice, nowMilliseconds));
        }),

      listed: (bot, most) =>
        all(
          `select delivery.*, message.author, message.author_bot, substr(message.text, 1, ${longestListed}) as text, message.created_ms, ${reminderColumns}, ${cardMessageColumns}, author.name as author_name, ${shownRoomName} as room_name, (select 1 from message_image where message_image.message = message.id limit 1) as images
            from delivery join message on message.id = delivery.message left join bot as author on author.id = message.author_bot left join room on room.id = delivery.room ${joinReminder} ${joinCardMessage}
            where delivery.bot = ? and delivery.ended_ms is null order by delivery.state = 'waiting', message.author <> 'user', delivery.id limit ?`,
          bot, most,
        ).map((row) => ({
          delivery: deliveryOf(row),
          message: Number(row["message"]),
          authorName: textOrNull(row["author_name"]),
          roomName: textOrNull(row["room_name"]),
          text: String(row["text"]),
          ...(row["images"] !== null && shownImages(database, [Number(row["message"])]).get(Number(row["message"]))),
          createdAtMilliseconds: Number(row["created_ms"]),
          cardOfOpenRun: row["told_ended_ms"] === null ? numberOrNull(row["told_number"]) : null,
          ...sentReminderOf(row),
          ...cardMessageOf(row),
        })),

      waitingOf: (message) =>
        all("select delivery.id, delivery.bot, bot.name from delivery join bot on bot.id = delivery.bot where delivery.message = ? and delivery.state = 'waiting' order by delivery.id", message)
          .map((row) => ({ delivery: Number(row["id"]), bot: Number(row["bot"]), name: String(row["name"]) })),

      isArchived,

      saveUserMessage: ({ request, project, to, text: given, quoted = null, images: newImages = [], ...rest }, nowMilliseconds) =>
        inTransaction(database, () => {
          const bots = [...new Set(to)];
          const text = given.toWellFormed();
          const earlier = request === undefined ? undefined : one("select id, room, text, quoted from message where request = ?", request);
          if (earlier) {
            const receivers = all("select distinct bot from delivery where message = ?", Number(earlier["id"])).map((row) => Number(row["bot"]));
            const isSame = earlier["room"] === null && earlier["text"] === text && earlier["quoted"] === quoted && isDeepEqual(images.of(Number(earlier["id"])), newImages) && receivers.length === bots.length && bots.every((bot) => receivers.includes(bot));
            return isSame ? { kind: "saved", message: Number(earlier["id"]) } : { kind: "requestReused" };
          }
          const isHere = (bot: number) => one("select 1 from bot where id = ? and project = ? and removed_ms is null and removing_ms is null", bot, project) !== undefined;
          if (!bots.length || !bots.every(isHere)) return { kind: "botNotFound" };
          if (bots.some(isArchived)) return { kind: "botArchived" };
          if (quoted !== null && !bots.every((bot) => quotes.isOfConversation(quoted, bot))) return { kind: "quoteNotFound" };
          const refusal = newImages.length ? refusalOfImages({ images: newImages, ...rest }, bots) : null;
          if (refusal) return refusal;
          const message = insert("insert into message (project, author, text, created_ms, request, quoted) values (?, 'user', ?, ?, ?, ?)", project, text, nowMilliseconds, request ?? null, quoted);
          images.save(message, newImages);
          bots.forEach((bot) => {
            write("insert into delivery (message, project, bot) values (?, ?, ?)", message, project, bot);
            releasePairsOf(bot, nowMilliseconds);
            userCalls.close("chat", bot, nowMilliseconds);
          });
          return { kind: "saved", message };
        }),

      paused: () => {
        const row = one("select paused_ms, paused_because, (select count(*) from delivery join bot on bot.id = delivery.bot where delivery.ended_ms is null and delivery.state = 'waiting' and bot.is_on = 1 and bot.removing_ms is null) as waiting from team where paused_ms is not null");
        return row ? { sinceMilliseconds: Number(row["paused_ms"]), because: row["paused_because"] === "firstStart" ? "firstStart" : "user", willGoOut: Number(row["waiting"]) } : null;
      },
      pause: (nowMilliseconds) => write("update team set paused_ms = ?, paused_because = 'user'", nowMilliseconds),
      endPause: (nowMilliseconds) => write("update team set paused_ms = null, paused_because = null, counting_since_ms = case when counting_since_ms is null then null else ? end where paused_ms is not null", nowMilliseconds),
      goOn: (bot, lastFailureAtMilliseconds) => write("update bot set went_on_ms = max(coalesce(went_on_ms, 0), ?) where id = ?", lastFailureAtMilliseconds, bot),
      emptyBox: (session) =>
        inTransaction(database, () => {
          letBoxGo(session);
          settleStops(session);
        }),
      settleStops,
      releasePair: (bot, other, heldAtMilliseconds, nowMilliseconds) => Number(database.prepare("update pair_hold set released_ms = ? where first_bot = ? and second_bot = ? and held_ms = ? and released_ms is null").run(nowMilliseconds, ...pairOf(bot, other), heldAtMilliseconds).changes) > 0,
    },
  };
}
