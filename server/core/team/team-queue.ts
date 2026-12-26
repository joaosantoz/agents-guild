import { labels } from "../agents/view.ts";
import { formatAddress } from "../ports/address.ts";
import { type AgentLimit, type AtLimit, type Delivery, type Held, type Line, type Listed, type Paused, type QueueStore, reasonTexts, type SavedChange, type SavedLimit, type UserMessage } from "../ports/deliveries.ts";
import type { SentReminder } from "../ports/own-reminders.ts";
import type { CardMessage } from "../ports/works.ts";
import type { SessionBot, SessionStore } from "../ports/sessions.ts";
import type { Session, Terminal } from "../ports/terminals.ts";
import { afterEvent, type DeliveryEvent, isWaitingToTryAgain } from "./delivery.ts";
import type { Delivering } from "./delivering.ts";
import type { KeyHours } from "./key-hours.ts";
import { mostFailuresInRow } from "./obstacles.ts";
import { failedTurnsInRow, type WaitReason, whyEachWaits } from "./queue.ts";
import { isSameTerminal } from "./rules.ts";
import { sightNow, type SightOptions, terminalOf } from "./seen.ts";
import { boxReadingOf, withoutStop } from "./stopped-box.ts";
import type { ShownFile, ShownImage } from "../ports/images.ts";
import type { ImageRules } from "./images-text.ts";
import { hourOf } from "./usage-limits.ts";

const mostListed = 20;
const keysTogether = 500;
const longestRefusal = 30_000;

export type TeamQueueOptions = {
  readonly images: ImageRules;
  readonly sight: SightOptions;
  readonly sessions: Pick<SessionStore, "bots" | "bot" | "saveBox">;
  readonly keyHours: Pick<KeyHours, "typed" | "save">;
  readonly queue: Pick<QueueStore, "atLimit" | "busy" | "limits" | "botOf" | "canGoOn" | "line" | "listed" | "waitingOf" | "isArchived" | "paused" | "pause" | "endPause" | "change" | "saveUserMessage" | "emptyBox" | "openOf" | "goOn" | "releasePair">;
  readonly delivering: Delivering;
  readonly terminals: () => readonly Terminal[];
  readonly release: (address: string, createdAtMilliseconds: number) => void;
  readonly onChange: () => void;
  readonly now: () => number;
  readonly newRun: () => string;
  readonly after: (milliseconds: number, run: () => void) => () => void;
};

export type LimitOfDelivery = {
  readonly of: "account" | "model";
  readonly model: string | null;
  readonly moment: "waits" | "soon" | "trying";
  readonly untilMilliseconds: number | null;
  readonly sinceMilliseconds: number;
  readonly triedAtMilliseconds: number | null;
};

export type LimitOfAgent = { readonly agent: string; readonly sinceMilliseconds: number; readonly untilMilliseconds: number | null; readonly nextTryAtMilliseconds: number | null; readonly hasEnded: boolean; readonly bots: readonly number[] };

export type OpenDelivery = {
  readonly id: number;
  readonly message: number;
  readonly author: { readonly kind: "user" | "app" } | { readonly kind: "bot"; readonly bot: number; readonly name: string };
  readonly roomName: string | null;
  readonly text: string;
  readonly images?: readonly ShownImage[];
  readonly files?: readonly ShownFile[];
  readonly createdAtMilliseconds: number;
  readonly state: "waiting" | "sending" | "arrived" | "unconfirmed";
  readonly waitsBecause: WaitReason | null;
  readonly reason: string | null;
  readonly tries: number;
  readonly nextTryAtMilliseconds: number | null;
  readonly waysOut: readonly ("cancel" | "newTerminal" | "sendAgain" | "tryNow" | "giveUp")[];
  readonly duringWork?: { readonly enteredAtMilliseconds: number | null };
  readonly limit?: LimitOfDelivery;
  readonly card?: number;
  readonly reminder?: SentReminder;
  readonly ofCard?: CardMessage;
};

export type HeldBox = { readonly because: Held; readonly address: string; readonly createdAtMilliseconds: number; readonly seen: string };
export type BotQueue = { readonly bot: number; readonly waiting: number; readonly deliveries: readonly OpenDelivery[]; readonly box: HeldBox | null; readonly stoppedByFailures: { readonly lastFailureAtMilliseconds: number } | null; readonly laterLimit?: LimitOfDelivery };
export type SentAgain = "called" | "joinedWaitingCall" | "notMember" | "botArchived" | "arrived" | "notInDoubt" | "unreadable";
export type Written = ReturnType<QueueStore["saveUserMessage"]> | { readonly kind: "invalidText"; readonly problem: string };

export type TeamQueue = {
  readonly changed: () => void;
  readonly view: () => { readonly pause: Paused | null; readonly bots: readonly BotQueue[]; readonly limits: readonly LimitOfAgent[] };
  readonly write: (message: UserMessage) => Written;
  readonly cancel: (delivery: number) => boolean;
  readonly sendAgain: (delivery: number) => Promise<SentAgain>;
  readonly tryNow: (delivery: number) => boolean;
  readonly giveUp: (delivery: number) => boolean;
  readonly goOnWith: (bot: number, lastFailureAtMilliseconds: number) => boolean;
  readonly releasePair: (bot: number, pair: { readonly other: number; readonly heldAtMilliseconds: number }) => boolean;
  readonly pause: () => void;
  readonly goOn: () => void;
  // The queue saw the box empty after a Stop, and already saved it.
  readonly boxReleased: (session: number, terminal: Session) => void;
  readonly emptyBox: (bot: number, box: Omit<HeldBox, "because">) => "emptied" | "changed";
  readonly whyWaits: (message: number) => ReadonlyMap<string, WaitReason>;
  readonly savedHeld: (session: Session) => "stopped" | "typed text" | null;
  readonly boxChanged: (session: Session, held: "stopped" | "typed text" | null) => void;
  readonly typed: (session: Session) => void;
  readonly terminalsChanged: () => void;
};

function waysOutOf(delivery: Delivery, line: Line, waitsBecause: WaitReason | null): OpenDelivery["waysOut"] {
  const { state, session } = delivery;
  if (delivery.early) return [];
  if (state === "waiting") return waitsBecause?.kind === "limit" ? ["tryNow", "cancel"] : ["cancel"];
  if (isWaitingToTryAgain(delivery)) return ["tryNow", "giveUp"];
  if (state !== "unconfirmed") return [];
  return session === line.session?.id ? ["cancel", "sendAgain", "newTerminal"] : ["cancel", "sendAgain"];
}

function stopOf(line: Line): BotQueue["stoppedByFailures"] {
  const [last] = line.lastTurns;
  return last && failedTurnsInRow(line) >= mostFailuresInRow ? { lastFailureAtMilliseconds: last.endedAtMilliseconds } : null;
}

function openStateOf(state: Delivery["state"]): OpenDelivery["state"] {
  if (state === "waiting" || state === "sending" || state === "arrived" || state === "unconfirmed") return state;
  throw new Error(`A delivery that is ${state} isn't open`);
}

function authorOf({ delivery: { author }, authorName }: Listed): OpenDelivery["author"] {
  return author.kind === "bot" ? { kind: "bot", bot: author.bot, name: authorName ?? "" } : { kind: author.kind };
}

function momentOf({ next }: SavedLimit, hour: number | null, now: number): LimitOfDelivery["moment"] {
  if (next === "now") return "trying";
  return next === "ended" || (hour !== null && now >= hour) ? "soon" : "waits";
}

function limitOf(delivery: Delivery, { limit: ofAgent }: Line, waitsBecause: WaitReason | null, isWorking: boolean, now: number): LimitOfDelivery | null {
  const { limit, state, marks, retries } = delivery;
  if (waitsBecause?.kind === "limit") {
    const { untilMilliseconds } = waitsBecause;
    return { of: "account", model: null, moment: untilMilliseconds === null ? "soon" : "waits", untilMilliseconds, sinceMilliseconds: ofAgent?.sinceMilliseconds ?? now, triedAtMilliseconds: null };
  }
  if (!limit || (state !== "sending" && state !== "arrived")) return null;
  // The agent went on by itself.
  if (isWorking && isWaitingToTryAgain(delivery)) return null;
  const last = marks.at(-1);
  // A try that the agent accepted is a turn as any other, and the refusal of a limit comes at once.
  if (state === "arrived" && retries.nextAtMilliseconds === null && now - (last?.arrivedAtMilliseconds ?? now) > longestRefusal) return null;
  const { of, model, sinceMilliseconds, refusedAtMilliseconds } = limit;
  const hour = Math.max((limit.next === "ended" ? null : limit.untilMilliseconds) ?? 0, hourOf(ofAgent, now) ?? 0) || null;
  const moment = momentOf(limit, hour, now);
  return { of, model, moment, untilMilliseconds: hour, sinceMilliseconds, triedAtMilliseconds: last?.kind === "goOn" && moment !== "trying" ? refusedAtMilliseconds : null };
}

function openDeliveryOf(listed: Listed, line: Line, whyWaits: (delivery: Delivery) => WaitReason | null, isWorking: boolean, now: number): OpenDelivery {
  const { delivery, message, roomName, text, images, files, createdAtMilliseconds, cardOfOpenRun, reminder, ofCard } = listed;
  const { id, state, reason, retries } = delivery;
  const waitsBecause = whyWaits(delivery);
  const limit = limitOf(delivery, line, waitsBecause, isWorking, now);
  const waysOut = waysOutOf(delivery, line, waitsBecause);
  const canCancel = waysOut.includes("cancel") || waysOut.includes("giveUp");
  return {
    id, message, author: authorOf(listed), roomName, text, ...(images && { images }), ...(files && { files }), createdAtMilliseconds,
    state: openStateOf(state),
    waitsBecause,
    reason: reason && reason.kind !== "goesOnAfterCrash" ? [reasonTexts[reason.kind], reason.detail].filter(Boolean).join(": ") : null,
    tries: retries.tries,
    nextTryAtMilliseconds: retries.nextAtMilliseconds,
    waysOut,
    ...(delivery.early && { duringWork: { enteredAtMilliseconds: delivery.early.enteredAtMilliseconds } }),
    ...(limit && { limit }),
    ...(canCancel && cardOfOpenRun !== null && { card: cardOfOpenRun }),
    ...(reminder && { reminder }),
    ...(ofCard && { ofCard }),
  };
}

type Limited = { readonly bot: number; readonly nextTryAtMilliseconds: number | null; readonly limit: LimitOfDelivery };

export function limitOfAgent(agent: string, saved: AgentLimit | null, waiting: readonly Limited[], now: number): readonly LimitOfAgent[] {
  const hour = hourOf(saved, now);
  if (hour === null && !waiting.length) return [];
  const since = [...waiting.map(({ limit }) => limit.sinceMilliseconds), saved?.sinceMilliseconds ?? now];
  const settled = waiting.filter(({ limit }) => limit.moment !== "trying");
  const nexts = waiting.flatMap(({ nextTryAtMilliseconds: next }) => (next !== null && next > now ? [next] : []));
  const until = waiting.map(({ limit }) => limit.untilMilliseconds).find((time) => time !== null) ?? null;
  return [{
    agent,
    sinceMilliseconds: Math.min(...since),
    untilMilliseconds: hour ?? until,
    nextTryAtMilliseconds: hour === null && nexts.length ? Math.min(...nexts) : null,
    hasEnded: hour === null && settled.length > 0 && settled.every(({ limit }) => limit.moment === "soon"),
    bots: [...new Set(waiting.map(({ bot }) => bot))].toSorted((one, other) => one - other),
  }];
}

const signatureOf = ({ session, isLive, status, statusChangedAtMilliseconds, turn, foregroundProgram, endsWithProgram }: Terminal) =>
  JSON.stringify([formatAddress(session.address), session.createdAtMilliseconds, isLive, status?.state, statusChangedAtMilliseconds, turn, foregroundProgram, endsWithProgram]);

export function createTeamQueue({ sight, sessions, keyHours, queue, delivering, terminals, release, onChange, now, newRun, after, images }: TeamQueueOptions): TeamQueue {
  const run = newRun();
  const emptied = new Map<number, number>();
  let signatures: ReadonlyMap<string, string> = new Map();
  let willTellKeys = false;

  function boxOf({ session }: SessionBot, line: Line): HeldBox | null {
    if (!session?.terminal) return null;
    const { wasStopped, hasTypedText, uses } = sight.boxOf(session.terminal);
    const because = line.session?.held ?? (wasStopped ? "stopped" : null) ?? (hasTypedText ? "typed text" : null);
    const { address, createdAtMilliseconds } = session.terminal;
    return because && { because, address: formatAddress(address), createdAtMilliseconds, seen: [run, session.id, uses, emptied.get(session.id) ?? 0, because].join(" ") };
  }

  function released(session: number, address: string, createdAtMilliseconds: number): void {
    emptied.set(session, (emptied.get(session) ?? 0) + 1);
    release(address, createdAtMilliseconds);
  }

  // After a Stop, the queue reads the box by itself. Until it finds something, the message only waits.
  function isReadingBox(bot: SessionBot, line: Line, seen: ReturnType<typeof sightNow>): boolean {
    const agent = sight.programs.get(bot.agent)?.agent;
    const terminal = terminalOf(bot, terminals());
    const reading = agent && terminal ? boxReadingOf(agent, line, seen, now()) : null;
    return reading === "afterTurn" || (reading === "now" && terminal !== null && delivering.isLooking(bot.id, terminal));
  }

  function reasonsIn(bot: SessionBot, line: Line, seen = sightNow(sight, bot, terminals()), isReading = isReadingBox(bot, line, seen)): (delivery: Delivery) => WaitReason | null {
    const shown = isReading ? withoutStop(line, seen) : { line, seen };
    return whyEachWaits(shown.line, shown.seen, now());
  }

  // A limit stopped a turn that the bot began by itself, so no message has it. After the hour, the message to go on tells it.
  function laterLimitIn(later: readonly AtLimit[], id: number, line: Line, isWorking: boolean): LimitOfDelivery | null {
    const limit = isWorking ? null : later.find(({ bot }) => bot === id)?.delivery.limit;
    if (!limit) return null;
    const hour = Math.max(limit.untilMilliseconds ?? 0, hourOf(line.limit, now()) ?? 0) || null;
    return { of: limit.of, model: limit.model, moment: momentOf(limit, hour, now()), untilMilliseconds: hour, sinceMilliseconds: limit.sinceMilliseconds, triedAtMilliseconds: null };
  }

  function queueOf(id: number, later: readonly AtLimit[]): readonly BotQueue[] {
    const bot = sessions.bot(id);
    if (!bot) return [];
    const line = queue.line(id, now());
    const seen = sightNow(sight, bot, terminals());
    const isReading = isReadingBox(bot, line, seen);
    const whyWaits = reasonsIn(bot, line, seen, isReading);
    const deliveries = queue.listed(id, mostListed).map((listed) => openDeliveryOf(listed, line, whyWaits, seen.status === "working", now()));
    const laterLimit = laterLimitIn(later, id, line, seen.status === "working");
    return [{ bot: id, waiting: line.waiting.length, deliveries, box: isReading ? null : boxOf(bot, line), stoppedByFailures: stopOf(line), ...(laterLimit && { laterLimit }) }];
  }

  function limitsIn(bots: readonly BotQueue[]): readonly LimitOfAgent[] {
    const waiting = Map.groupBy(
      bots.flatMap(({ bot, deliveries, laterLimit }) => [...deliveries, ...(laterLimit ? [{ limit: laterLimit, nextTryAtMilliseconds: null }] : [])].flatMap(({ limit, nextTryAtMilliseconds }) => (limit?.of === "account" ? [{ bot, limit, nextTryAtMilliseconds }] : []))),
      ({ bot }) => sessions.bot(bot)?.agent ?? "",
    );
    const saved = queue.limits();
    return [...new Set([...saved.keys(), ...waiting.keys()])].toSorted().flatMap((agent) => limitOfAgent(agent, saved.get(agent) ?? null, waiting.get(agent) ?? [], now()));
  }

  function canTryNow(delivery: number): boolean {
    const id = queue.botOf(delivery);
    const bot = id === null ? null : sessions.bot(id);
    if (!bot) return false;
    const line = queue.line(bot.id, now());
    const waiting = line.waiting.find((candidate) => candidate.id === delivery);
    return !waiting || reasonsIn(bot, line)(waiting)?.kind === "limit";
  }

  const botWith = (isWanted: (session: NonNullable<SessionBot["session"]>) => boolean) => sessions.bots().find((id) => {
    const session = sessions.bot(id)?.session;
    return session ? isWanted(session) : false;
  });

  const botAt = ({ address, createdAtMilliseconds }: Session) =>
    botWith(({ terminal }) => terminal !== null && formatAddress(terminal.address) === formatAddress(address) && terminal.createdAtMilliseconds === createdAtMilliseconds);

  function changed(): void {
    delivering.lookAtNew();
    onChange();
  }

  const telling = <Given extends readonly unknown[], Value>(action: (...given: Given) => Value) => (...given: Given): Value => {
    const result = action(...given);
    changed();
    return result;
  };

  function apply(delivery: number, event: DeliveryEvent): SavedChange | null {
    const bot = queue.botOf(delivery);
    const change = queue.change(delivery, (saved, time) => afterEvent(saved, event, time), now());
    if (change && bot !== null) delivering.look(bot);
    return change;
  }

  async function sendAgain(id: number): Promise<SentAgain> {
    const bot = queue.botOf(id);
    const delivery = bot === null ? undefined : queue.openOf(bot).find((open) => open.id === id && open.state === "unconfirmed");
    if (bot === null || !delivery) return "notInDoubt";
    const search = await delivering.searchAgain(bot, delivery).catch(() => "unreadable" as const);
    if (search === "arrived" || search === "unreadable") return search;
    if (queue.isArchived(bot)) return "botArchived";
    const change = apply(id, { kind: "sentAgain", isKnown: search === "known" && queue.canGoOn(id) });
    return change?.triesAgain ? "called" : (change?.resent?.kind ?? "notInDoubt");
  }

  return {
    changed,

    view: () => {
      const later = queue.atLimit().filter((one) => one.later);
      const bots = [...new Set([...queue.busy(), ...later.map(({ bot }) => bot)])].toSorted((one, other) => one - other).flatMap((bot) => queueOf(bot, later));
      return { pause: queue.paused(), bots, limits: limitsIn(bots) };
    },

    write: telling((message) => {
      const problem = images.problemWith(message);
      return problem ? { kind: "invalidText", problem } : queue.saveUserMessage({ ...message, seenBy: images.seenBy, filesSeenBy: images.filesSeenBy, limitsOfAgents: images.limitsOfAgents }, now());
    }),

    cancel: telling((delivery) => apply(delivery, { kind: "cancelled", by: "user" }) !== null),
    tryNow: telling((delivery) => canTryNow(delivery) && apply(delivery, { kind: "triedNow" }) !== null),
    giveUp: telling((delivery) => apply(delivery, { kind: "gaveUp" }) !== null),
    sendAgain: (delivery) => sendAgain(delivery).finally(changed),

    goOnWith: telling((bot, lastFailureAtMilliseconds) => {
      const stop = stopOf(queue.line(bot, now()));
      if (stop?.lastFailureAtMilliseconds !== lastFailureAtMilliseconds) return false;
      queue.goOn(bot, lastFailureAtMilliseconds);
      delivering.look(bot);
      return true;
    }),

    releasePair: telling((bot, { other, heldAtMilliseconds }) => {
      const isReleased = queue.releasePair(bot, other, heldAtMilliseconds, now());
      if (isReleased) [bot, other].forEach(delivering.look);
      return isReleased;
    }),

    pause: telling(() => {
      if (!queue.paused()) queue.pause(now());
    }),

    goOn: telling(() => {
      queue.endPause(now());
      delivering.lookAtAll();
    }),

    boxReleased: (session, { address, createdAtMilliseconds }) => released(session, formatAddress(address), createdAtMilliseconds),

    emptyBox: telling((id, { address, createdAtMilliseconds, seen }) => {
      const bot = sessions.bot(id);
      const box = bot && boxOf(bot, queue.line(id, now()));
      if (!bot?.session || !box || box.address !== address || box.createdAtMilliseconds !== createdAtMilliseconds || box.seen !== seen) return "changed";
      queue.emptyBox(bot.session.id);
      released(bot.session.id, address, createdAtMilliseconds);
      delivering.look(id);
      return "emptied";
    }),

    whyWaits: (message) =>
      new Map(
        queue.waitingOf(message).flatMap(({ delivery, bot: id, name }) => {
          const bot = sessions.bot(id);
          if (!bot) return [];
          const line = queue.line(id, now());
          const waiting = line.waiting.find((candidate) => candidate.id === delivery);
          const reason = waiting && reasonsIn(bot, line)(waiting);
          return reason ? [[name, reason] as const] : [];
        }),
      ),

    savedHeld: (session) => {
      const bot = botAt(session);
      const held = bot === undefined ? null : queue.line(bot, now()).session?.held;
      return held === "stopped" || held === "typed text" ? held : null;
    },

    boxChanged: (session, held) => {
      sessions.saveBox(session, held);
      const bot = botAt(session);
      if (bot !== undefined) delivering.look(bot);
    },

    typed: ({ address, createdAtMilliseconds }) => {
      const terminal = terminals().find((listed) => listed.labels[labels.team] === sight.team && isSameTerminal(listed, { address, createdAtMilliseconds }));
      if (!terminal) return;
      keyHours.typed(terminal.session, sight.boxOf(terminal.session).uses, now());
      if (willTellKeys) return;
      willTellKeys = true;
      after(keysTogether, () => {
        willTellKeys = false;
        keyHours.save();
        onChange();
      });
    },

    terminalsChanged: () => {
      const next = new Map(terminals().filter((terminal) => terminal.labels[labels.team] === sight.team).map((terminal) => [terminal.labels[labels.session] ?? "", signatureOf(terminal)]));
      const different = [...new Set([...signatures.keys(), ...next.keys()])].filter((session) => signatures.get(session) !== next.get(session));
      if (!different.length) return;
      different.map((label) => botWith(({ id }) => String(id) === label)).forEach((bot) => bot !== undefined && delivering.look(bot));
      signatures = next;
    },
  };
}
