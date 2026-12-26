import { type AtLimit, type Delivery, isWaitingAtLimit, type QueueStore } from "../ports/deliveries.ts";
import type { SessionBot, SessionStore } from "../ports/sessions.ts";
import type { Session, Terminal, Terminals } from "../ports/terminals.ts";
import type { BackgroundFollower } from "./background.ts";
import { afterEvent } from "./delivery.ts";
import type { KeyHours } from "./key-hours.ts";
import { chooseDelivery, type Seen } from "./queue.ts";
import { isSameTerminal } from "./rules.ts";
import { seenIn, type SightOptions, terminalOf } from "./seen.ts";
import type { Sessions } from "./sessions.ts";
import { laterTurnsOf } from "./later-turns.ts";
import { isLastTurn } from "./turn.ts";
import { createTurnReader, type ReadTurn } from "./turn-reader.ts";
import { graceMilliseconds } from "./usage-limits.ts";

const lookInterval = 5000;
const checkAgain = 60_000;
// hc can end a terminal some time after it was asked to.
const longestClose = 30_000;

export type LimitQuestionsOptions = {
  readonly sight: SightOptions;
  readonly queue: Pick<QueueStore, "atLimit" | "laterMarks" | "askToClose" | "change" | "changeLater">;
  readonly sessions: Pick<SessionStore, "bot" | "lastConversation">;
  readonly live: Pick<Sessions, "stateOf" | "look" | "closeOfChange" | "turnOffAtLimit">;
  readonly background: Pick<BackgroundFollower, "lookNow" | "viewOf">;
  readonly terminals: Pick<Terminals, "read" | "screen">;
  readonly listed: () => readonly Terminal[];
  readonly lastKeyOf: KeyHours["lastOf"];
  readonly isConnected: () => boolean;
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onChange: () => void;
  readonly onSettled: (bot: number) => void;
  readonly onError: (bot: number, error: unknown) => void;
};

export type LimitQuestions = {
  // True only while the app expects to close the question that is open in the terminal of this bot. Otherwise it is of the user.
  readonly willClose: (bot: number) => boolean;
  readonly start: () => void;
  readonly stop: () => void;
};

type Checked = { readonly refusedAtMilliseconds: number; readonly willClose: boolean; readonly uses: number; readonly atMilliseconds: number };
// Says if the refusal that was saved is the last thing in the conversation.
function endsWithTheLimit({ turn, entries }: ReadTurn, mark: string, { delivery, later }: AtLimit): boolean {
  const last = later && laterTurnsOf(entries, later.works).at(-1);
  if (later && !(last?.isLast && last.isAtLimit)) return false;
  const ended = last ? last.turn : turn;
  if (ended.kind !== "failed" || ended.limit === undefined || ended.hasGoneOn) return false;
  return ended.atMilliseconds === delivery.limit?.refusedAtMilliseconds && (later !== undefined || isLastTurn(entries, mark));
}

type Reading = { readonly seen: Seen; readonly uses: number };

// At a limit that ends in days, Claude Code opens a question, and nothing is typed while it is open.
// After the hour, the app closes that terminal and the bot opens again in the same conversation.
export function followLimitQuestions({ sight, queue, sessions, live, background, terminals, listed, isConnected, lastKeyOf, now, after, onChange, onSettled, onError }: LimitQuestionsOptions): LimitQuestions {
  const checks = new Map<number, Checked>();
  const running = new Set<number>();
  const closing = new Map<number, { readonly session: number; readonly sinceMilliseconds: number }>();
  const told = new Map<number, boolean>();
  const reader = createTurnReader(now, queue.laterMarks);
  let isStopped = false;
  let cancel: (() => void) | null = null;

  // The memory has a key that isn't saved yet, and the database the ones of before a restart.
  const wasTyped = ({ session }: SessionBot, { limit }: Delivery): boolean =>
    Math.max(session?.usedAtMilliseconds ?? -Infinity, (session?.terminal && lastKeyOf(session.terminal)) ?? -Infinity) >= (limit?.refusedAtMilliseconds ?? -Infinity);
  const usesOf = (session: Session) => sight.boxOf(session).uses;
  const leave = ({ bot, delivery: { id }, later }: AtLimit): void => {
    if (later) return queue.changeLater(bot, (saved) => afterEvent(saved, { kind: "questionLeft" }, now())?.delivery ?? null);
    queue.change(id, (saved, time) => afterEvent(saved, { kind: "questionLeft" }, time), now());
  };

  // A click of "Try now" and the answer of another bot don't bring the close forward.
  const isAfterTheHour = ({ limit }: Delivery) => {
    const until = limit?.untilMilliseconds ?? null;
    return until !== null && now() >= Math.max(until, sight.awakeSince?.() ?? -Infinity) + graceMilliseconds;
  };

  async function isStillTheLimit(bot: SessionBot, one: AtLimit): Promise<boolean> {
    const conversations = sight.programs.get(bot.agent)?.conversations;
    const { delivery, later } = one;
    const { text: mark = "", sendingAtMilliseconds = 0 } = delivery.marks.at(-1) ?? {};
    if (!conversations) return false;
    const read = await reader.read({ bot: bot.id, delivery: delivery.id, mark, folder: bot.folder, conversations, isOfRoom: later !== undefined, find: () => conversations.find(bot.folder, mark, sendingAtMilliseconds, sessions.lastConversation(bot.id)) });
    return read !== null && read.conversation === bot.session?.conversation && endsWithTheLimit(read, mark, one);
  }

  // Everything is read again here. What can't be known is a doubt, and in doubt the question stays.
  async function readQuestion(bot: SessionBot, known: Session, one: AtLimit): Promise<Reading | null> {
    const agent = sight.programs.get(bot.agent)?.agent;
    const uses = usesOf(known);
    if (!agent?.isLimitQuestion || wasTyped(bot, one.delivery) || !(await isStillTheLimit(bot, one))) return null;
    await background.lookNow(bot.id);
    const works = background.viewOf(bot.id, bot.session?.id ?? null);
    if (works.kind !== "known" || works.total > 0) return null;
    const screen = await terminals.screen(known.address);
    const terminal = await terminals.read(known.address);
    const seen = seenIn({ ...sight, isAtRest: () => false }, bot, terminal);
    if (!agent.isLimitQuestion(screen) || !terminal?.isLive || !seen || seen.status !== "blocked" || terminal.status?.blockedKind === "permission") return null;
    return seen.terminal || seen.hasTypedText || seen.wasStopped ? null : { seen, uses };
  }

  async function close(bot: SessionBot, known: Session, { id }: Delivery, { seen, uses }: Reading): Promise<void> {
    const isAsked = queue.askToClose(bot.id, (line) => {
      const { open } = line;
      const present = sessions.bot(bot.id);
      if (open?.id !== id || !present || wasTyped(present, open) || usesOf(known) !== uses) return null;
      // The hour is read again here. After a click of "Try now" too, the bots close 20 s apart.
      const spaced = { ...line, open: { ...open, limit: open.limit && { ...open.limit, next: "hour" as const } } };
      const isItsTurn = chooseDelivery(spaced, { ...seen, status: "done" }, "", now()).claimed?.delivery.id === id;
      return isItsTurn ? afterEvent(open, { kind: "questionClosing", session: seen.session }, now()) : null;
    }, now());
    if (!isAsked) return;
    closing.set(bot.id, { session: seen.session, sinceMilliseconds: now() });
    checks.delete(bot.id);
    await live.closeOfChange(bot.id, seen.session);
    await live.look(bot.id);
    onSettled(bot.id);
  }

  const isClosing = (bot: number, session: number | null): boolean => {
    const last = closing.get(bot);
    return last !== undefined && last.session === session && now() - last.sinceMilliseconds < longestClose;
  };

  // The server stopped after it saved that it would close, or hc didn't close. It is one try, so the question stays.
  async function followClosing(bot: SessionBot, one: AtLimit): Promise<void> {
    const { delivery, later } = one;
    const session = bot.session;
    if (isClosing(bot.id, session?.id ?? null)) return;
    if (session?.id !== delivery.session) {
      const state = live.stateOf(bot.id, terminalOf(bot, listed()))?.kind;
      if (state === "notStarted") await live.turnOffAtLimit(bot.id);
      // The queue moves a delivery to the new session, and nobody else moves the turn that the bot began by itself.
      if (later && session && (state === "ready" || state === "asking")) queue.changeLater(bot.id, (saved) => ({ ...saved, session: session.id }));
      return;
    }
    const terminal = session?.terminal ? await terminals.read(session.terminal.address) : null;
    if (session?.terminal && isSameTerminal(terminal, session.terminal) && terminal.isLive) leave(one);
  }

  function isChecked(bot: number, { limit }: Delivery, uses: number, isTime: boolean): boolean {
    const last = checks.get(bot);
    if (!last || last.refusedAtMilliseconds !== limit?.refusedAtMilliseconds || last.uses !== uses) return false;
    return now() - last.atMilliseconds < checkAgain && !(isTime && last.willClose);
  }

  async function look(one: AtLimit): Promise<void> {
    const { bot: id, delivery, isHeld } = one;
    const bot = sessions.bot(id);
    const { limit } = delivery;
    if (!bot?.isOn || !limit || !isWaitingAtLimit(delivery)) return;
    if (limit.question?.state === "closing") return followClosing(bot, one);
    const known = bot.session?.terminal;
    if (!known || bot.session?.id !== delivery.session || terminalOf(bot, listed())?.status?.state !== "blocked") return void checks.delete(id);
    const uses = usesOf(known);
    const isTime = isAfterTheHour(delivery);
    if (isChecked(id, delivery, uses, isTime)) return;
    const save = (willClose: boolean) => checks.set(id, { refusedAtMilliseconds: limit.refusedAtMilliseconds, willClose, uses, atMilliseconds: now() });
    const reading = isHeld || limit.untilMilliseconds === null || limit.question ? null : await readQuestion(bot, known, one).catch((error: unknown) => {
      save(false);
      throw error;
    });
    if (isStopped) return;
    save(reading !== null);
    if (reading && isTime) await close(bot, known, delivery, reading);
  }

  // Before the first look at a new question the app expects to close it, so the Inbox doesn't show a line for some seconds.
  function isNew(bot: number): boolean {
    const known = sessions.bot(bot)?.session?.id ?? null;
    return isClosing(bot, known) || queue.atLimit().some((one) => one.bot === bot && !one.isHeld && one.delivery.session === known && (one.delivery.limit?.untilMilliseconds ?? null) !== null && !one.delivery.limit?.question);
  }

  const willClose = (bot: number): boolean => checks.get(bot)?.willClose ?? isNew(bot);

  function tell(bot: number): void {
    const is = willClose(bot);
    if (told.get(bot) === is) return;
    told.set(bot, is);
    onChange();
  }

  function tryLook(one: AtLimit): void {
    const { bot } = one;
    if (running.has(bot)) return;
    running.add(bot);
    void look(one).catch((error: unknown) => {
      if (!isStopped) onError(bot, error);
    }).then(() => {
      running.delete(bot);
      if (!isStopped) tell(bot);
    });
  }

  function lookAtAll(): void {
    if (isStopped) return;
    cancel = after(lookInterval, lookAtAll);
    if (!isConnected()) return;
    try {
      const open = queue.atLimit();
      [...told.keys()].filter((bot) => !open.some((one) => one.bot === bot)).forEach((bot) => {
        checks.delete(bot);
        closing.delete(bot);
        tell(bot);
        told.delete(bot);
      });
      open.forEach(tryLook);
    } catch (error) {
      onError(0, error);
    }
  }

  return {
    willClose,
    start: lookAtAll,
    stop: () => {
      isStopped = true;
      cancel?.();
    },
  };
}
