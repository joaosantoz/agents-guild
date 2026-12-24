import { labels } from "../agents/view.ts";
import { formatAddress } from "../ports/address.ts";
import { type Delivery, type Held, type Line, type Listed, type Paused, type QueueStore, reasonTexts, type SavedChange, type UserMessage } from "../ports/deliveries.ts";
import type { SessionBot, SessionStore } from "../ports/sessions.ts";
import type { Session, Terminal } from "../ports/terminals.ts";
import { afterEvent, type DeliveryEvent, isWaitingToTryAgain } from "./delivery.ts";
import type { Delivering } from "./delivering.ts";
import { mostFailuresInRow } from "./obstacles.ts";
import { failedTurnsInRow, type WaitReason, whyEachWaits } from "./queue.ts";
import { isSameTerminal } from "./rules.ts";
import { seenIn, type SightOptions } from "./seen.ts";
import { problemWithText } from "./text.ts";

const mostListed = 20;
const keysTogether = 500;

export type TeamQueueOptions = {
  readonly sight: SightOptions;
  readonly sessions: Pick<SessionStore, "bots" | "bot" | "saveBox">;
  readonly queue: Pick<QueueStore, "busy" | "botOf" | "line" | "listed" | "waitingOf" | "paused" | "pause" | "change" | "saveUserMessage" | "emptyBox" | "openOf" | "goOn" | "releasePair">;
  readonly delivering: Delivering;
  readonly terminals: () => readonly Terminal[];
  readonly release: (address: string, createdAtMilliseconds: number) => void;
  readonly onChange: () => void;
  readonly now: () => number;
  readonly newRun: () => string;
  readonly after: (milliseconds: number, run: () => void) => () => void;
};

export type OpenDelivery = {
  readonly id: number;
  readonly message: number;
  readonly author: { readonly kind: "user" | "app" } | { readonly kind: "bot"; readonly bot: number; readonly name: string };
  readonly roomName: string | null;
  readonly text: string;
  readonly createdAtMilliseconds: number;
  readonly state: "waiting" | "sending" | "arrived" | "unconfirmed";
  readonly waitsBecause: WaitReason | null;
  readonly reason: string | null;
  readonly tries: number;
  readonly nextTryAtMilliseconds: number | null;
  readonly waysOut: readonly ("cancel" | "newTerminal" | "sendAgain" | "tryNow" | "giveUp")[];
};

export type HeldBox = { readonly because: Held; readonly address: string; readonly createdAtMilliseconds: number; readonly seen: string };
export type BotQueue = { readonly bot: number; readonly waiting: number; readonly deliveries: readonly OpenDelivery[]; readonly box: HeldBox | null; readonly stoppedByFailures: { readonly lastFailureAtMilliseconds: number } | null };
export type SentAgain = "called" | "joinedWaitingCall" | "notMember" | "arrived" | "notInDoubt" | "unreadable";
export type Written = ReturnType<QueueStore["saveUserMessage"]> | { readonly kind: "invalidText"; readonly problem: string };

export type TeamQueue = {
  readonly changed: () => void;
  readonly view: () => { readonly pause: Paused | null; readonly bots: readonly BotQueue[] };
  readonly write: (message: UserMessage) => Written;
  readonly cancel: (delivery: number) => boolean;
  readonly sendAgain: (delivery: number) => Promise<SentAgain>;
  readonly tryNow: (delivery: number) => boolean;
  readonly giveUp: (delivery: number) => boolean;
  readonly goOnWith: (bot: number, lastFailureAtMilliseconds: number) => boolean;
  readonly releasePair: (bot: number, pair: { readonly other: number; readonly heldAtMilliseconds: number }) => boolean;
  readonly pause: () => void;
  readonly goOn: () => void;
  readonly emptyBox: (bot: number, box: Omit<HeldBox, "because">) => "emptied" | "changed";
  readonly whyWaits: (message: number) => ReadonlyMap<string, WaitReason>;
  readonly savedHeld: (session: Session) => "stopped" | "typed text" | null;
  readonly boxChanged: (session: Session, held: "stopped" | "typed text" | null) => void;
  readonly typed: (session: Session) => void;
  readonly terminalsChanged: () => void;
};

const nothingSeen = { hasTypedText: false, terminal: null, status: null } as const;

function waysOutOf(delivery: Delivery, line: Line): OpenDelivery["waysOut"] {
  const { state, session } = delivery;
  if (state === "waiting") return ["cancel"];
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

function openDeliveryOf(listed: Listed, line: Line, whyWaits: (delivery: Delivery) => WaitReason | null): OpenDelivery {
  const { delivery, message, roomName, text, createdAtMilliseconds } = listed;
  const { id, state, reason, retries } = delivery;
  return {
    id, message, author: authorOf(listed), roomName, text, createdAtMilliseconds,
    state: openStateOf(state),
    waitsBecause: whyWaits(delivery),
    reason: reason && [reasonTexts[reason.kind], reason.detail].filter(Boolean).join(": "),
    tries: retries.tries,
    nextTryAtMilliseconds: retries.nextAtMilliseconds,
    waysOut: waysOutOf(delivery, line),
  };
}

const signatureOf = ({ session, isLive, status, statusChangedAtMilliseconds, turn, foregroundProgram, endsWithProgram }: Terminal) =>
  JSON.stringify([formatAddress(session.address), session.createdAtMilliseconds, isLive, status?.state, statusChangedAtMilliseconds, turn, foregroundProgram, endsWithProgram]);

export function createTeamQueue({ sight, sessions, queue, delivering, terminals, release, onChange, now, newRun, after }: TeamQueueOptions): TeamQueue {
  const run = newRun();
  const emptied = new Map<number, number>();
  let signatures: ReadonlyMap<string, string> = new Map();
  let willTellKeys = false;

  function terminalOf({ session }: SessionBot): Terminal | null {
    const saved = session?.terminal;
    return (saved && terminals().find((terminal) => isSameTerminal(terminal, saved))) ?? null;
  }

  function boxOf({ session }: SessionBot, line: Line): HeldBox | null {
    if (!session?.terminal) return null;
    const { wasStopped, hasTypedText, uses } = sight.boxOf(session.terminal);
    const because = line.session?.held ?? (wasStopped ? "stopped" : null) ?? (hasTypedText ? "typed text" : null);
    const { address, createdAtMilliseconds } = session.terminal;
    return because && { because, address: formatAddress(address), createdAtMilliseconds, seen: [run, session.id, uses, emptied.get(session.id) ?? 0, because].join(" ") };
  }

  const reasonsIn = (bot: SessionBot, line: Line) => whyEachWaits(line, seenIn(sight, bot, terminalOf(bot)) ?? { ...nothingSeen, isReady: Boolean(bot.session?.terminal) }, now());

  function queueOf(id: number): readonly BotQueue[] {
    const bot = sessions.bot(id);
    if (!bot) return [];
    const line = queue.line(id, now());
    const whyWaits = reasonsIn(bot, line);
    return [{ bot: id, waiting: line.waiting.length, deliveries: queue.listed(id, mostListed).map((listed) => openDeliveryOf(listed, line, whyWaits)), box: boxOf(bot, line), stoppedByFailures: stopOf(line) }];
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
    if (search !== "notFound") return search;
    return apply(id, { kind: "sentAgain" })?.resent?.kind ?? "notInDoubt";
  }

  return {
    changed,

    view: () => ({ pause: queue.paused(), bots: queue.busy().flatMap(queueOf) }),

    write: telling((message) => {
      const problem = problemWithText(message.text);
      return problem ? { kind: "invalidText", problem } : queue.saveUserMessage(message, now());
    }),

    cancel: telling((delivery) => apply(delivery, { kind: "cancelled", by: "user" }) !== null),
    tryNow: telling((delivery) => apply(delivery, { kind: "triedNow" }) !== null),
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
      queue.pause(null);
      delivering.lookAtAll();
    }),

    emptyBox: telling((id, { address, createdAtMilliseconds, seen }) => {
      const bot = sessions.bot(id);
      const box = bot && boxOf(bot, queue.line(id, now()));
      if (!bot?.session || !box || box.address !== address || box.createdAtMilliseconds !== createdAtMilliseconds || box.seen !== seen) return "changed";
      queue.emptyBox(bot.session.id);
      emptied.set(bot.session.id, (emptied.get(bot.session.id) ?? 0) + 1);
      release(address, createdAtMilliseconds);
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
      if (willTellKeys || !terminals().some((terminal) => terminal.labels[labels.team] === sight.team && isSameTerminal(terminal, { address, createdAtMilliseconds }))) return;
      willTellKeys = true;
      after(keysTogether, () => {
        willTellKeys = false;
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
