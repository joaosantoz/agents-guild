import { typedText } from "../ports/agent.ts";
import type { Conversations } from "../ports/conversations.ts";
import { type DecideEarly, type Delivery, isTryAskedFor, isWaitingAtLimit, type Letter, type Line, type QueueStore, type SavedChange } from "../ports/deliveries.ts";
import type { Folders } from "../ports/folders.ts";
import type { SessionBot, SessionStore } from "../ports/sessions.ts";
import type { SendReport, Session, Terminal, Terminals } from "../ports/terminals.ts";
import { afterEvent, type DeliveryEvent } from "./delivery.ts";
import { createEarlyDelivering } from "./early-delivering.ts";
import { instructionsFile } from "./instructions-file.ts";
import { type OpeningMenus, seenOn } from "./opening-menus.ts";
import { pairLimitOf } from "./pairs.ts";
import { chooseDelivery, nextLookOfHeld, type Seen } from "./queue.ts";
import { isSameTerminal } from "./rules.ts";
import { seenIn, type SightOptions } from "./seen.ts";
import type { SendRecords } from "./send-records.ts";
import { chooseAfterStop, createStoppedBoxes, provesEmptyBox } from "./stopped-box.ts";
import type { Sessions, TeamProgram } from "./sessions.ts";
import { isLastTurn } from "./turn.ts";
import { hasStopped, isTurnOver, isEndOfStop } from "./turn-end.ts";
import { createTurnReader, type ReadTurn } from "./turn-reader.ts";
import { graceMilliseconds } from "./usage-limits.ts";

const soon = 1000;
const afterError = 5000;
const longestAfterError = 60_000;
const longestCall = 12_000;
const longestReading = 30_000;
const freshFor = 1000;
const quietAfterKeys = 2000;
// A look at the box of a stopped agent takes about 2 seconds. One that takes longer than this doesn't hide that the bot may need the user.
const longestQuietLook = 5000;

export type DeliveringOptions = SightOptions & {
  readonly sessions: Pick<SessionStore, "bots" | "bot" | "isResumed" | "lastConversation">;
  readonly queue: Pick<QueueStore, "openOf" | "hasWaitingModel" | "laterMarks" | "cancelledInDoubt" | "hasWaiting" | "waitingAfter" | "busy" | "openEarly" | "changeEarly" | "sendsDuringWork" | "canGoEarly" | "giveUpLostStarts" | "line" | "claim" | "change" | "settleStops">;
  readonly live: Pick<Sessions, "stateOf" | "followConversation">;
  readonly terminals: Pick<Terminals, "read" | "screen" | "send">;
  readonly menus: OpeningMenus;
  readonly records?: SendRecords;
  readonly folders: Pick<Folders, "digestOf">;
  readonly asksUser?: (bot: number, terminal: Terminal) => boolean;
  readonly lookForRest?: (bot: number) => Promise<boolean>;
  // Reads the work in the background again, because what is known can be from before the end of the turn.
  readonly lookForWorks?: (bot: number) => Promise<void>;
  // When the user last pressed Stop on the page while the bot worked on this delivery.
  readonly stopAskedFor?: (delivery: number) => number | null;
  readonly box: {
    // The box of a stopped session was seen empty, and its next message is saved as going out.
    readonly released: (session: number, terminal: Session) => void;
    // Nothing was typed after that, so the session is held by the Stop again.
    readonly held: (terminal: Session) => void;
  };
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly newMark: () => string;
  readonly onError: (bot: number, error: unknown) => void;
  readonly onChange?: () => void;
};

export type Delivering = {
  readonly look: (bot: number) => void;
  readonly lookAtAll: () => void;
  readonly lookAtNew: () => void;
  // The box of this stopped bot is still being read: nothing needed the user until now, and it isn't late. The page is told when it gets late.
  readonly isLooking: (bot: number, terminal: Terminal) => boolean;
  readonly searchAgain: (bot: number, delivery: Delivery) => Promise<"arrived" | "known" | "notFound">;
  readonly stop: () => Promise<void>;
};

type Place = { readonly bot: SessionBot; readonly program: TeamProgram; readonly terminal: Terminal | null; readonly isAtRest: boolean; readonly readAtMilliseconds: number; readonly wasUsed: () => boolean };
type Cause = "change" | "time";
type Work = { asked: Cause | null; errorsInRow: number; running: Promise<void> | null; cancel: (() => void) | null };

const earliest = (times: readonly (number | null)[]): number | null => times.reduce((first, time) => (first === null || (time !== null && time < first) ? time : first), null);

function lazily<Value>(run: () => Promise<Value>): () => Promise<Value> {
  let running: Promise<Value> | null = null;
  return () => (running ??= run());
}

function endedIn({ session }: SessionBot, terminal: Terminal | null, delivery: Delivery): boolean {
  if (session?.id !== delivery.session) return true;
  return session?.terminal !== null && session?.terminal !== undefined && !(isSameTerminal(terminal, session.terminal) && terminal.isLive);
}

function timeOfNextTry({ waiting, open, pairs }: Line, now: number): number | null {
  const limits = open ? [] : [...pairs.values()].map(({ sentAtMilliseconds, hold }) => pairLimitOf(sentAtMilliseconds, hold, now));
  const times = [...(open ? [open] : waiting).map(({ retries }) => retries.nextAtMilliseconds), ...limits.map((limit) => (limit.kind === "limited" ? limit.untilMilliseconds : null))];
  return earliest(times.filter((time) => time !== null && time > now));
}

const isStillAtLimit = ({ turn, entries }: ReadTurn, { state }: Delivery, mark: string): boolean => state === "arrived" && turn.kind === "failed" && turn.limit !== undefined && !turn.hasGoneOn && isLastTurn(entries, mark);

export function createDelivering(options: DeliveringOptions): Delivering {
  const { sessions, queue, live, terminals, menus, folders, programs, boxOf, records, asksUser = () => false, lookForRest, stopAskedFor, box, now, after, newMark, onError, onChange } = options;
  const reader = createTurnReader(now, queue.laterMarks);
  const works = new Map<number, Work>();
  const readings = new Set<(error: Error) => void>();
  const toldProblems = new Map<number, number>();
  const lastUses = new Map<number, { readonly uses: number; readonly sinceMilliseconds: number }>();
  const stoppedBoxes = createStoppedBoxes(now);
  // After a restart, the time when the server found the message.
  const lastFromUser = new Map<number, number>();
  const lateLooks = new Map<number, { readonly at: number; readonly cancel: () => void }>();
  let lastDelivery = 0;
  let isStopped = false;

  async function inTime<Value>(milliseconds: number, what: string, work: Promise<Value>): Promise<Value> {
    const limit = Promise.withResolvers<never>();
    const cancel = after(milliseconds, () => limit.reject(new Error(`${what} didn't answer in ${milliseconds / 1000} s`)));
    return Promise.race([work, limit.promise]).finally(cancel);
  }

  async function reading<Value>(milliseconds: number, what: string, read: () => Promise<Value>): Promise<Value> {
    if (isStopped) throw new Error("the queue stopped");
    const end = Promise.withResolvers<never>();
    readings.add(end.reject);
    return Promise.race([inTime(milliseconds, what, read()), end.promise]).finally(() => readings.delete(end.reject));
  }

  const readTerminal = async (session: Session | null): Promise<Terminal | null> => session && reading(longestCall, "hc get", () => terminals.read(session.address));

  async function hasOnlyBackground(bot: number, terminal: Terminal | null): Promise<boolean> {
    if (!lookForRest || terminal?.status?.state !== "working") return false;
    return reading(longestCall, "the work in the background", () => lookForRest(bot)).catch(() => false);
  }

  function save(delivery: Delivery, event: DeliveryEvent, decideEarly?: DecideEarly): SavedChange | null {
    const change = queue.change(delivery.id, (saved, time) => afterEvent(saved, event, time), now(), decideEarly);
    if (change) records?.changed(delivery, change.delivery);
    if (change) onChange?.();
    change?.freed.forEach(look);
    return change;
  }

  const tell = (delivery: Delivery, event: DeliveryEvent, decideEarly?: DecideEarly) => (isStopped ? null : save(delivery, event, decideEarly));

  function readTurn({ bot, program }: Place, delivery: Delivery): Promise<ReadTurn | null> {
    const { text: mark = "", sendingAtMilliseconds = 0 } = delivery.marks.at(-1) ?? {};
    const conversations: Conversations = program.conversations;
    const isPresent = delivery.session === bot.session?.id;
    const find = () => reading(longestReading, "the conversation", () => (isPresent ? live.followConversation(bot.id, mark, sendingAtMilliseconds, () => !isStopped) : conversations.find(bot.folder, mark, sendingAtMilliseconds, sessions.lastConversation(bot.id))));
    const read: Conversations["read"] = (...asked) => reading(longestReading, "the conversation", () => conversations.read(...asked));
    return reader.read({ bot: bot.id, delivery: delivery.id, mark, folder: bot.folder, conversations: { read }, find, isOfRoom: delivery.room !== null });
  }

  // The terminal ended while the turn waited for a limit. The turn goes on in the next one, if it opened the same conversation.
  function waitForNextTerminal({ bot, terminal }: Place, delivery: Delivery, mark: string, { turn, conversation }: ReadTurn): number | null {
    const known = tell(delivery, { kind: "turnRead", mark, turn })?.delivery ?? delivery;
    const { session } = bot;
    if (!session || session.id === known.session || live.stateOf(bot.id, terminal)?.kind !== "ready") return null;
    tell(known, session.conversation === conversation ? { kind: "moved", session: session.id } : { kind: "terminalEnded", mark, turn });
    return now();
  }

  // The time of the interruption in the conversation counts too, because the status can stay the same while a work in the background goes on.
  function isStoppedOnPage(delivery: Delivery, read: ReadTurn | null, endedAtMilliseconds: number): boolean {
    const interruptions = read?.entries.flatMap((entry) => (entry.kind === "ended" && entry.how === "interrupted" ? [entry.atMilliseconds] : [])) ?? [];
    return isEndOfStop(stopAskedFor?.(delivery.id) ?? null, [endedAtMilliseconds, ...interruptions]);
  }

  // The agent goes on only where it has the message. The first mark is the one of the message.
  async function knows({ bot, program }: Pick<Place, "bot" | "program">, { marks }: Delivery): Promise<boolean> {
    const [first] = marks;
    if (!first || marks.length < 2) return false;
    const last = bot.session?.conversation ?? sessions.lastConversation(bot.id);
    const found = await reading(longestReading, "the conversation", () => program.conversations.find(bot.folder, first.text, first.sendingAtMilliseconds, last));
    return found !== null && found.conversation === last;
  }

  // Its terminal ended, so the try goes in the next one, after a turn that is open there or that waits for a limit.
  async function moveToNextTerminal(place: Place, delivery: Delivery): Promise<number | null> {
    const { bot, terminal } = place;
    const { session } = bot;
    const isBusy = queue.openOf(bot.id).some((open) => open.session === session?.id || (open.id !== delivery.id && isWaitingAtLimit(open)));
    if (!session || session.id === delivery.session || isBusy || live.stateOf(bot.id, terminal)?.kind !== "ready") return null;
    const isKnown = await knows(place, delivery);
    tell(delivery, isKnown ? { kind: "moved", session: session.id } : { kind: "terminalEnded", mark: delivery.marks.at(-1)?.text ?? "", turn: { kind: "absent" } });
    return now();
  }

  // `readEarly` says what happened to the message that was sent into this turn. It is asked after the turn is read, so it is never older.
  async function follow(place: Place, delivery: Delivery, readEarly: () => Promise<DecideEarly | undefined>): Promise<number | null> {
    const { bot, terminal } = place;
    const mark = delivery.marks.at(-1)?.text ?? "";
    const status = place.isAtRest ? "done" : (terminal?.status?.state ?? null);
    const hasEnded = endedIn(bot, terminal, delivery);
    if (delivery.state === "sending" && !hasEnded) records?.read(delivery, terminal, place.readAtMilliseconds);
    if (!hasEnded && delivery.state === "arrived" && !hasStopped(status) && status !== "blocked") return null;
    const read = await readTurn(place, delivery);
    if (read && isTryAskedFor(delivery)) {
      tell(delivery, { kind: "markFound", mark });
      return now();
    }
    if (hasEnded && isTryAskedFor(delivery)) return moveToNextTerminal(place, delivery);
    if (hasEnded && read && isStillAtLimit(read, delivery, mark)) return waitForNextTerminal(place, delivery, mark, read);
    if (hasEnded) {
      const change = tell(delivery, { kind: "terminalEnded", mark, turn: read?.turn ?? { kind: "absent" }, isStoppedOnPage: isStoppedOnPage(delivery, read, now()) }, await readEarly());
      return change?.delivery.state === "arrived" ? now() : null;
    }
    // The agent can ask what to do at its limit: that question doesn't hide how the turn ended.
    const asksAboutLimit = status === "blocked" && read?.turn.kind === "failed" && read.turn.limit !== undefined && !read.turn.hasGoneOn;
    if (delivery.state === "arrived" && status === "blocked" && !asksAboutLimit) return null;
    if (!read) {
      tell(delivery, { kind: "markMissing", mark });
      return delivery.state === "sending" ? now() + soon : null;
    }
    if (delivery.state !== "arrived") {
      tell(delivery, { kind: "markFound", mark });
      return now();
    }
    const still = { status: asksAboutLimit ? "done" : status, statusChangedAtMilliseconds: terminal?.statusChangedAtMilliseconds ?? now(), conversationChangedAtMilliseconds: read.changedAtMilliseconds };
    if (!isTurnOver(read.turn, still, now())) return now() + soon;
    if (tell(delivery, { kind: "turnRead", mark, turn: read.turn, isStoppedOnPage: isStoppedOnPage(delivery, read, still.statusChangedAtMilliseconds) }, await readEarly())) return now();
    const goesOnUntil = read.changedAtMilliseconds + graceMilliseconds;
    return delivery.limit && read.turn.kind === "failed" && read.turn.hasGoneOn && now() < goesOnUntil ? goesOnUntil : null;
  }

  async function findLate({ bot, program }: Place, delivery: Delivery): Promise<void> {
    for (const { text: mark, sendingAtMilliseconds } of delivery.marks.filter(({ arrivedAtMilliseconds }) => arrivedAtMilliseconds === null)) {
      if (await reading(longestReading, "the conversation", () => program.conversations.find(bot.folder, mark, sendingAtMilliseconds, sessions.lastConversation(bot.id)))) tell(delivery, { kind: "markFound", mark });
    }
  }

  async function type({ program: { agent }, readAtMilliseconds }: Place, terminal: Terminal, { delivery, text }: Letter, isDuringWork = false): Promise<SendReport> {
    records?.began(delivery, terminal, readAtMilliseconds);
    const report = await inTime(longestCall, "hc send", terminals.send(terminal.session.address, typedText([agent], text), { onlyIfIdle: terminal.status?.state === "idle", ...(isDuringWork && { onlyIfWorking: true }), createdAtMilliseconds: terminal.session.createdAtMilliseconds })).catch((error: unknown) => {
      records?.ended(delivery, terminal.session, { kind: "failed", error: "noReport" });
      throw error;
    });
    if (report.kind !== "refused") records?.ended(delivery, terminal.session, report.ending ?? { kind: "failed", error: "unknown" });
    return report;
  }

  function wasJustUsed(session: number, terminal: Session): boolean {
    const { uses } = boxOf(terminal);
    const known = lastUses.get(session) ?? { uses: 0, sinceMilliseconds: -Infinity };
    const last = known.uses === uses ? known : { uses, sinceMilliseconds: now() };
    lastUses.set(session, last);
    return now() - last.sinceMilliseconds < quietAfterKeys;
  }

  const canSendNew = ({ id, session }: SessionBot, open: readonly Delivery[]) => session !== null && queue.hasWaiting(id) && !open.some((delivery) => delivery.session === session.id);

  async function lookForMenu({ bot, program }: Place, { session }: Terminal): Promise<boolean> {
    const { hasOpenMenu, looksBeforeEachMessage } = program.agent;
    if (!hasOpenMenu) return false;
    const screen = await reading(longestCall, "hc read", () => terminals.screen(session.address)).catch(() => null);
    const seen = seenOn(screen, hasOpenMenu);
    menus.saw(bot.id, session, seen === "menu" && looksBeforeEachMessage ? "notEmpty" : seen);
    onChange?.();
    return seen !== "clear";
  }

  // Reading the screen takes a moment, so what allowed the send is read again after it.
  async function canStillSend(place: Place, known: Terminal): Promise<boolean> {
    const { bot, wasUsed } = place;
    const terminal = await readTerminal(known.session).catch(() => null);
    const present = sessions.bot(bot.id);
    const seen = present && terminal?.isLive ? seenIn({ ...options, isAtRest: () => place.isAtRest }, present, terminal) : null;
    const { isPaused, session } = queue.line(bot.id, now());
    if (!seen || !present?.isOn || isStopped || isPaused || session?.held || wasUsed()) return false;
    return seen.isReady && seen.terminal === null && !seen.hasTypedText && !seen.wasStopped && terminal?.status?.state === known.status?.state;
  }

  // Without "looksBeforeEachMessage", only the first message of a conversation that opened again: a menu can be open there with the agent "idle", and Enter would choose in it.
  async function isHeldByMenu(place: Place, terminal: Terminal): Promise<boolean> {
    const { session } = place.bot;
    const { hasOpenMenu, looksBeforeEachMessage = false } = place.program.agent;
    const isFirstAfterOpening = session !== null && !session.hasReceived && sessions.isResumed(session.id);
    if (!hasOpenMenu || !(looksBeforeEachMessage || isFirstAfterOpening)) return false;
    return (await lookForMenu(place, terminal)) || !(await canStillSend(place, terminal));
  }

  // "empty" only when two readings, one second apart, have the same empty box and nothing changed between them.
  async function lookAtStoppedBox({ bot, program: { agent }, wasUsed }: Place, terminal: Terminal, seen: Seen): Promise<"empty" | number | null> {
    const next = stoppedBoxes.next(bot.id, agent, terminal, queue.line(bot.id, now()), seen, boxOf(terminal.session).uses);
    if (next.kind === "none") return null;
    if (next.kind === "later") return next.atMilliseconds;
    const screen = await reading(longestCall, "hc read", () => terminals.screen(terminal.session.address)).catch(() => null);
    if (wasUsed()) return now() + soon;
    const isEmpty = provesEmptyBox(agent, screen);
    if (next.kind === "first" || !isEmpty) {
      const secondAt = stoppedBoxes.saw(bot.id, terminal, next.key, isEmpty);
      if (!isEmpty) onChange?.();
      return secondAt;
    }
    stoppedBoxes.forget(bot.id);
    return "empty";
  }

  async function send(place: Place, hasReadInstructions: boolean, instructions: string | null): Promise<number | null> {
    const { bot, terminal } = place;
    const seen = seenIn({ ...options, isAtRest: () => place.isAtRest }, bot, terminal);
    if (!terminal || !seen || isStopped) return null;
    if (place.wasUsed() || wasJustUsed(seen.session, terminal.session)) return now() + soon;
    const nextLook = menus.nextLook(bot.id, terminal.session);
    if (nextLook !== null && now() < nextLook) return nextLook;
    if (nextLook !== null) return (await lookForMenu(place, terminal)) ? menus.nextLook(bot.id, terminal.session) : now();
    if (!hasReadInstructions && canSendNew(bot, queue.openOf(bot.id))) return now();
    if (queue.giveUpLostStarts(now())) onChange?.();
    const look = await lookAtStoppedBox(place, terminal, seen);
    if (isStopped || sessions.bot(bot.id)?.session?.id !== seen.session) return null;
    // The user can say that the box is empty during the reading.
    const seenNow = { ...seen, wasStopped: boxOf(terminal.session).wasStopped };
    let next: number | null = null;
    let wasReleased = false;
    const letter = queue.claim(bot.id, (line) => {
      const canSendLater = !line.isPaused && line.isBotOn && seen.isReady && !line.session?.held && !seen.wasStopped && !seen.hasTypedText && !seen.terminal && hasStopped(seen.status);
      next = canSendLater ? earliest([timeOfNextTry(line, now()), ...nextLookOfHeld(line, seen, now())].filter((time) => time !== null)) : null;
      const mark = newMark();
      const afterStop = look === "empty" ? chooseAfterStop(line, seenNow, mark, now()) : null;
      wasReleased = afterStop !== null;
      return afterStop ?? chooseDelivery(line, seenNow, mark, now());
    }, now(), instructions);
    if (!letter) return earliest([next, typeof look === "number" ? look : null].filter((time) => time !== null));
    if (wasReleased) box.released(seen.session, terminal.session);
    onChange?.();
    if (letter.problem) {
      // The queue tries every few seconds, so the log has the cause once for each message.
      if (toldProblems.get(bot.id) !== letter.delivery.id) onError(bot.id, letter.problem.error);
      toldProblems.set(bot.id, letter.delivery.id);
      if (wasReleased) box.held(terminal.session);
      save(letter.delivery, { kind: "sendAnswered", mark: letter.delivery.marks.at(-1)?.text ?? "", report: { kind: "refused", reason: letter.problem.reason } });
      return now();
    }
    if (!wasReleased && (await isHeldByMenu(place, terminal))) {
      save(letter.delivery, { kind: "sendAnswered", mark: letter.delivery.marks.at(-1)?.text ?? "", report: { kind: "refused", reason: "blocked" } });
      return menus.nextLook(bot.id, terminal.session) ?? now();
    }
    const report = await type(place, terminal, letter);
    if (wasReleased && report.kind === "refused") box.held(terminal.session);
    if (wasReleased && report.kind !== "refused") queue.settleStops(seen.session);
    save(letter.delivery, { kind: "sendAnswered", mark: letter.delivery.marks.at(-1)?.text ?? "", report });
    return now() + soon;
  }

  const early = createEarlyDelivering({
    sessions, queue, live, readTerminal, readTurn, wasJustUsed, asksUser, now, newMark,
    ...(records && { records }),
    ...(onChange && { onChange }),
    isHeldByMenu: (bot, terminal) => menus.nextLook(bot, terminal) !== null,
    seenIn: (bot, terminal) => seenIn(options, bot, terminal),
    readScreen: (session) => reading(longestCall, "hc read", () => terminals.screen(session.address)).catch(() => null),
    reading: (read) => reading(longestReading, "the conversation", read),
    type: (place, terminal, letter) => type(place, terminal, letter, true),
    isStopped: () => isStopped,
  });

  async function step(id: number, cause: Cause): Promise<number | null> {
    const bot = sessions.bot(id);
    const program = programs.get(bot?.agent ?? "");
    if (!bot || !program) return null;
    const session = bot.session?.terminal ?? null;
    const [open, late] = [queue.openOf(id), cause === "change" ? queue.cancelledInDoubt(id) : []];
    reader.keepOnly(id, open.map((delivery) => delivery.id));
    if (!open.length && !late.length && !queue.hasWaiting(id) && menus.nextLook(id, session) === null) return null;
    const readPlace = async (): Promise<Place> => {
      const uses = session && boxOf(session).uses;
      const first = await readTerminal(session);
      const wasAtRest = await hasOnlyBackground(id, first);
      const terminal = wasAtRest ? await readTerminal(session) : first;
      const isAtRest = wasAtRest && terminal?.status?.state === "working";
      return { bot, program, terminal, isAtRest, readAtMilliseconds: now(), wasUsed: () => session !== null && boxOf(session).uses !== uses };
    };
    const canSend = canSendNew(bot, open);
    const readInstructions = () => reading(longestCall, instructionsFile, () => folders.digestOf(bot.folder, instructionsFile));
    const [place, instructions] = await Promise.all([readPlace(), canSend ? readInstructions() : null]);
    const errors: unknown[] = [];
    const keep = (error: unknown) => {
      errors.push(error);
      return null;
    };
    let isPresentUnknown = false;
    const tried = early.openTry(place);
    const readTry = lazily(async () => (tried ? early.read(place, tried, open.find((delivery) => delivery.id === tried.joined)) : undefined));
    const times: (number | null)[] = [];
    for (const delivery of open.filter(({ state }) => cause === "change" || state !== "unconfirmed")) {
      times.push(await follow(place, delivery, async () => (delivery.id === tried?.joined ? (await readTry())?.decide : undefined)).catch((error: unknown) => {
        isPresentUnknown ||= delivery.session === bot.session?.id;
        return keep(error);
      }));
    }
    const nextOfTry = tried ? await readTry().then((read) => (read && !isStopped ? early.settle(place, read) : null), keep) : null;
    for (const delivery of late) await findLate(place, delivery).catch(keep);
    const canGoNow = !isPresentUnknown && times.every((time) => time === null);
    if (canGoNow && canSend && queue.hasWaitingModel(id)) await reading(longestReading, "the conversation", async () => options.lookForWorks?.(id)).catch(() => null);
    const next = !canGoNow ? null : await send(now() - place.readAtMilliseconds > freshFor ? await readPlace() : place, canSend, instructions);
    const nextEarly = tried || errors.length || isStopped ? null : await early.send(place);
    if (errors.length) throw errors[0];
    return earliest([...times, next, nextOfTry, nextEarly].filter((time) => time !== null));
  }

  const isAskedAgain = ({ asked }: Work) => asked !== null && !isStopped;
  const look = (id: number) => ask(id, "change");

  async function tryStep(id: number, work: Work, cause: Cause): Promise<{ readonly at: number | null; readonly cause: Cause }> {
    try {
      const at = await step(id, cause);
      work.errorsInRow = 0;
      return { at, cause: "time" };
    } catch (error) {
      const wait = Math.min(afterError * 2 ** work.errorsInRow, longestAfterError);
      work.errorsInRow += 1;
      if (!isStopped) onError(id, error);
      if (!isStopped && work.errorsInRow === 1) onChange?.();
      return { at: now() + wait, cause };
    }
  }

  async function run(id: number, work: Work): Promise<void> {
    const cause = work.asked ?? "time";
    work.asked = null;
    const trying = tryStep(id, work, cause);
    lookAtNewExcept(id);
    const next = await trying;
    lookAtNew();
    if (isAskedAgain(work)) return run(id, work);
    work.running = null;
    if (next.at !== null && !isStopped) work.cancel = after(Math.max(0, next.at - now()), () => ask(id, next.cause));
  }

  function ask(id: number, cause: Cause): void {
    if (isStopped) return;
    const work = works.get(id) ?? { asked: null, errorsInRow: 0, running: null, cancel: null };
    works.set(id, work);
    work.asked = work.asked === "change" ? "change" : cause;
    work.cancel?.();
    work.cancel = null;
    work.running ??= run(id, work);
  }

  function newDeliveries(): { readonly added: ReturnType<QueueStore["waitingAfter"]>; readonly freed: readonly number[] } {
    try {
      const added = queue.waitingAfter(lastDelivery);
      return { added, freed: added.some(({ isFromUser }) => isFromUser) ? queue.busy() : [] };
    } catch {
      return { added: [], freed: [] };
    }
  }

  function lookAtNewExcept(id: number | null): void {
    if (isStopped) return;
    const { added, freed } = newDeliveries();
    lastDelivery = added.at(-1)?.delivery ?? lastDelivery;
    added.filter(({ isFromUser }) => isFromUser).forEach(({ bot }) => lastFromUser.set(bot, now()));
    new Set([...added.map(({ bot }) => bot), ...freed].filter((bot) => bot !== id)).forEach(look);
  }

  const lookAtNew = () => lookAtNewExcept(null);

  async function searchAgain(id: number, delivery: Delivery): Promise<"arrived" | "known" | "notFound"> {
    const bot = sessions.bot(id);
    const program = programs.get(bot?.agent ?? "");
    const mark = delivery.marks.at(-1);
    if (!bot || !program || !mark) throw new Error("the conversations of this bot can't be read");
    const found = await reading(longestReading, "the conversation", () => program.conversations.find(bot.folder, mark.text, mark.sendingAtMilliseconds, sessions.lastConversation(id)));
    if (!found) return (await knows({ bot, program }, delivery)) ? "known" : "notFound";
    look(id);
    return "arrived";
  }

  function tellWhenLate(id: number, at: number): void {
    if (isStopped || lateLooks.get(id)?.at === at) return;
    lateLooks.get(id)?.cancel();
    const cancel = after(at - now(), () => {
      lateLooks.delete(id);
      if (!isStopped) onChange?.();
    });
    lateLooks.set(id, { at, cancel });
  }

  function isLooking(id: number, terminal: Terminal): boolean {
    const work = works.get(id);
    const lateAt = Math.max(lastFromUser.get(id) ?? 0, terminal.statusChangedAtMilliseconds ?? 0) + longestQuietLook;
    if (!work || work.errorsInRow > 0 || stoppedBoxes.asksUser(id, terminal) || now() >= lateAt) return false;
    tellWhenLate(id, lateAt);
    return true;
  }

  return {
    look,
    isLooking,
    searchAgain,
    lookAtNew,
    lookAtAll: () => sessions.bots().forEach((id) => look(id)),
    stop: async () => {
      isStopped = true;
      works.forEach(({ cancel }) => cancel?.());
      lateLooks.forEach(({ cancel }) => cancel());
      readings.forEach((abandon) => abandon(new Error("the queue stopped")));
      await Promise.all([...works.values()].map(({ running }) => running));
    },
  };
}
