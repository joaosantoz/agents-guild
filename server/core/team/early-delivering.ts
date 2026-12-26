import type { TeamAgent } from "../ports/agent.ts";
import type { Conversations, EarlyPlace } from "../ports/conversations.ts";
import type { DecideEarly, Delivery, Letter, Line, QueueStore } from "../ports/deliveries.ts";
import type { EarlyReading, EarlyTry } from "../ports/early-tries.ts";
import type { SessionBot, SessionStore } from "../ports/sessions.ts";
import type { SendReport, Session, Terminal } from "../ports/terminals.ts";
import { refusedMilliseconds } from "./delivery-times.ts";
import { afterEarlyReading, afterEarlySend, chooseEarly } from "./early-tries.ts";
import { seenOn } from "./opening-menus.ts";
import type { Seen } from "./queue.ts";
import { isSameTerminal } from "./rules.ts";
import type { SendRecords } from "./send-records.ts";
import type { Sessions, TeamProgram } from "./sessions.ts";
import { provesEmptyBox } from "./stopped-box.ts";
import { hasStopped } from "./turn-end.ts";
import type { ReadTurn } from "./turn-reader.ts";

// While the agent works, nothing tells the app that the message left its line or that a question closed.
const lookAgain = 2000;
const tryAgain = 5000;

// The longest text, with what the app adds to it, that was seen to arrive whole in Claude Code 2.1.358 during a turn.
export const longestEarlyText = 2000;

export type EarlyPlaceOfBot = { readonly bot: SessionBot; readonly program: TeamProgram; readonly terminal: Terminal | null; readonly isAtRest: boolean; readonly readAtMilliseconds: number; readonly wasUsed: () => boolean };

export type EarlyDeliveringOptions = {
  readonly sessions: Pick<SessionStore, "bot" | "lastConversation">;
  readonly queue: Pick<QueueStore, "line" | "hasWaiting" | "openEarly" | "changeEarly" | "sendsDuringWork" | "canGoEarly">;
  readonly live: Pick<Sessions, "stateOf" | "followConversation">;
  readonly records?: Pick<SendRecords, "changed">;
  // A question or a permission that the app knows, also while hc still says "working".
  readonly asksUser: (bot: number, terminal: Terminal) => boolean;
  readonly isHeldByMenu: (bot: number, terminal: Session) => boolean;
  readonly wasJustUsed: (session: number, terminal: Session) => boolean;
  readonly seenIn: (bot: SessionBot, terminal: Terminal) => Seen | null;
  readonly readTerminal: (session: Session | null) => Promise<Terminal | null>;
  readonly readScreen: (session: Session) => Promise<string | null>;
  readonly readTurn: (place: EarlyPlaceOfBot, delivery: Delivery) => Promise<ReadTurn | null>;
  readonly reading: <Value>(read: () => Promise<Value>) => Promise<Value>;
  readonly type: (place: EarlyPlaceOfBot, terminal: Terminal, letter: Letter) => Promise<SendReport>;
  readonly isStopped: () => boolean;
  readonly now: () => number;
  readonly newMark: () => string;
  readonly onChange?: () => void;
};

export type EarlyDelivering = {
  // The message that was sent into an open turn, while nobody knows if it entered.
  readonly openTry: (place: Pick<EarlyPlaceOfBot, "bot" | "program">) => EarlyTry | null;
  readonly read: (place: EarlyPlaceOfBot, early: EarlyTry, joined: Delivery | undefined) => Promise<DecideEarly>;
  readonly settle: (place: EarlyPlaceOfBot, decide: DecideEarly) => number | null;
  readonly send: (place: EarlyPlaceOfBot) => Promise<number | null>;
};

type EarlyPlaceOf = NonNullable<Conversations["earlyPlaceOf"]>;

const isFinal = ({ kind }: EarlyPlace): boolean => kind === "enteredTurn" || kind === "beganTurn";

// What either of the conversations says. One that never had the message says nothing.
const togetherOf = (places: readonly EarlyPlace[]): EarlyPlace => places.find(isFinal) ?? places.find(({ kind }) => kind === "waitsInAgent") ?? { kind: "notKnown" };

const isOver = (terminal: Terminal | null): boolean => terminal !== null && !terminal.isLive;

const isPresent = ({ session }: SessionBot, early: EarlyTry): boolean => session?.id === early.session;

const showsFreeBox = (agent: TeamAgent, screen: string | null): boolean => agent.hasOpenMenu !== undefined && seenOn(screen, agent.hasOpenMenu) === "clear" && provesEmptyBox(agent, screen);

export function createEarlyDelivering(options: EarlyDeliveringOptions): EarlyDelivering {
  const { sessions, queue, live, records, asksUser, isHeldByMenu, wasJustUsed, seenIn, readTerminal, readScreen, readTurn, reading, type, isStopped, now, newMark, onChange } = options;
  // Where the joined message is in its conversation, so that each look reads only from there.
  const starts = new Map<number, { readonly mark: string; readonly conversation: string; readonly position: string }>();

  async function startOf({ bot, program }: EarlyPlaceOfBot, joined: Delivery | undefined): Promise<{ readonly conversation: string; readonly position: string } | null> {
    const mark = joined?.marks.at(-1);
    const known = starts.get(bot.id);
    if (!mark || known?.mark === mark.text) return known ?? null;
    const found = await reading(() => program.conversations.find(bot.folder, mark.text, mark.sendingAtMilliseconds, sessions.lastConversation(bot.id)));
    if (found) starts.set(bot.id, { mark: mark.text, conversation: found.conversation, position: found.position });
    return found;
  }

  // A conversation that was deleted can't say anything anymore, and waiting for it would hold the queue of the bot.
  async function placeIn({ bot, program }: EarlyPlaceOfBot, placeOf: EarlyPlaceOf, conversation: string, mark: string, position: string | null): Promise<EarlyPlace> {
    try {
      return await reading(() => placeOf(bot.folder, conversation, mark, position));
    } catch (error) {
      if (await reading(() => program.conversations.exists(bot.folder, conversation, true))) throw error;
      return { kind: "notKnown" };
    }
  }

  // Claude Code can go to another conversation without telling, and take what waits along.
  async function placeElsewhere(place: EarlyPlaceOfBot, placeOf: EarlyPlaceOf, early: EarlyTry): Promise<EarlyPlace> {
    const { bot, program } = place;
    const { mark, sendingAtMilliseconds, conversations } = early;
    const found = await reading(() => (isPresent(bot, early) ? live.followConversation(bot.id, mark, sendingAtMilliseconds, () => !isStopped()) : program.conversations.find(bot.folder, mark, sendingAtMilliseconds, sessions.lastConversation(bot.id))));
    return !found || conversations.includes(found.conversation) ? { kind: "notKnown" } : placeIn(place, placeOf, found.conversation, mark, null);
  }

  // hc can forget a terminal, and that doesn't prove that its agent ended.
  function terminalNow({ session, isAtRest }: { readonly session: Session | null; readonly isAtRest: boolean }, terminal: Terminal | null): EarlyReading["terminal"] {
    if (!session || !terminal || !isSameTerminal(terminal, session)) return { kind: "unknown" };
    if (isOver(terminal)) return { kind: "ended" };
    const state = terminal.status?.state ?? null;
    if (isAtRest || hasStopped(state)) return { kind: "idle", sinceMilliseconds: terminal.statusChangedAtMilliseconds ?? now() };
    return { kind: state === "working" || state === "blocked" ? "working" : "unknown" };
  }

  async function read(place: EarlyPlaceOfBot, early: EarlyTry, joined: Delivery | undefined): Promise<DecideEarly> {
    const placeOf = place.program.conversations.earlyPlaceOf;
    if (!placeOf) throw new Error("this agent doesn't say where a message sent during a turn is");
    const terminal = terminalNow({ session: early.terminal, isAtRest: isPresent(place.bot, early) && place.isAtRest }, isPresent(place.bot, early) ? place.terminal : await readTerminal(early.terminal));
    const start = await startOf(place, joined);
    const places: EarlyPlace[] = [];
    for (const conversation of early.conversations) places.push(await placeIn(place, placeOf, conversation, early.mark, start?.conversation === conversation ? start.position : null));
    const known = togetherOf(places);
    const isStill = terminal.kind !== "working";
    const found = isStill && !isFinal(known) ? togetherOf([known, await placeElsewhere(place, placeOf, early)]) : known;
    // The session is over, and nothing proves how its agent ended. Without this, the message would hold the queue for ever.
    const isLost = early.isSessionOver && terminal.kind === "unknown";
    const seen: EarlyReading = isLost ? { place: isFinal(found) ? found : { kind: "notKnown" }, terminal: { kind: "ended" } } : { place: found, terminal };
    return (delivery, together, time) => (delivery.early?.mark === early.mark ? afterEarlyReading(delivery, together, seen, time) : null);
  }

  function openTry({ bot, program }: Pick<EarlyPlaceOfBot, "bot" | "program">): EarlyTry | null {
    if (!program.conversations.earlyPlaceOf || !queue.hasWaiting(bot.id)) return null;
    const early = queue.line(bot.id, now()).waiting.find((delivery) => delivery.early)?.early;
    return early && early.enteredAtMilliseconds === null ? early : null;
  }

  function settle({ bot }: EarlyPlaceOfBot, decide: DecideEarly): number | null {
    const step = queue.changeEarly(bot.id, decide, now());
    if (!step) return now() + lookAgain;
    if (step.outcome) starts.delete(bot.id);
    if (step.delivery.marks.length) records?.changed({ ...step.delivery, state: "sending" }, step.delivery);
    onChange?.();
    return step.outcome ? now() : null;
  }

  const choose = (line: Line) => chooseEarly(line, now());

  function nextTryOf(bot: number): number | null {
    const times = queue.line(bot, now()).waiting.flatMap(({ author, retries: { nextAtMilliseconds: next } }) => (author.kind === "user" && next !== null && next > now() ? [next] : []));
    return times.length ? Math.min(...times) : null;
  }

  // All that is known without waiting for anything. It is asked before the first reading and again after the last one.
  function canType({ bot, wasUsed }: EarlyPlaceOfBot, terminal: Terminal): boolean {
    const present = sessions.bot(bot.id);
    const seen = present && seenIn(present, terminal);
    if (!seen || !present.isOn || isStopped() || wasUsed() || wasJustUsed(seen.session, terminal.session)) return false;
    if (terminal.status?.state !== "working" || live.stateOf(bot.id, terminal)?.kind !== "ready") return false;
    return seen.terminal === null && !seen.hasTypedText && !seen.wasStopped && !isHeldByMenu(bot.id, terminal.session) && !asksUser(bot.id, terminal);
  }

  async function send(place: EarlyPlaceOfBot): Promise<number | null> {
    const { bot, program, terminal } = place;
    if (!program.conversations.earlyPlaceOf || !queue.hasWaiting(bot.id) || !queue.sendsDuringWork(bot.id)) return null;
    if (terminal?.status?.state !== "working" || place.isAtRest) return null;
    const joined = queue.canGoEarly(bot.id, choose, longestEarlyText, now());
    if (!joined) return nextTryOf(bot.id);
    const later = now() + tryAgain;
    if (!canType(place, terminal)) return later;
    const turn = await readTurn(place, joined);
    if (turn?.turn.kind !== "open" || !showsFreeBox(program.agent, await readScreen(terminal.session))) return later;
    const last = await readTerminal(terminal.session);
    if (!last?.isLive || last.turn !== terminal.turn || !canType(place, last) || !queue.sendsDuringWork(bot.id)) return later;
    const mark = newMark();
    const letter = queue.openEarly(bot.id, mark, choose, now(), null, longestEarlyText);
    if (!letter) return later;
    onChange?.();
    const report = await type(place, last, letter);
    if (!queue.changeEarly(bot.id, (delivery, _joined, time) => afterEarlySend(delivery, mark, report, time), now())) return now() + lookAgain;
    onChange?.();
    return now() + refusedMilliseconds;
  }

  return { openTry, read, settle, send };
}
