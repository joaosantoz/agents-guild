import { type Delivery, isWaitingAtLimit, type QueueStore } from "../ports/deliveries.ts";
import type { SessionBot, SessionStore } from "../ports/sessions.ts";
import type { Session, Terminal, Terminals } from "../ports/terminals.ts";
import type { BackgroundFollower } from "./background.ts";
import { afterEvent, type DeliveryEvent } from "./delivery.ts";
import { chooseDelivery, type Seen } from "./queue.ts";
import { isSameTerminal } from "./rules.ts";
import { seenIn, type SightOptions, terminalOf } from "./seen.ts";
import type { Sessions } from "./sessions.ts";
import { isLastTurn } from "./turn.ts";
import { createTurnReader } from "./turn-reader.ts";
import { graceMilliseconds } from "./usage-limits.ts";

const lookInterval = 5000;
const checkAgain = 60_000;

export type LimitQuestionsOptions = {
  readonly sight: SightOptions;
  readonly queue: Pick<QueueStore, "atLimit" | "askToClose" | "change">;
  readonly sessions: Pick<SessionStore, "bot">;
  readonly live: Pick<Sessions, "stateOf" | "look" | "closeOfChange" | "turnOffAtLimit">;
  readonly background: Pick<BackgroundFollower, "lookNow" | "viewOf">;
  readonly terminals: Pick<Terminals, "read" | "screen">;
  readonly listed: () => readonly Terminal[];
  readonly isConnected: () => boolean;
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onChange: () => void;
  readonly onSettled: (bot: number) => void;
  readonly onError: (bot: number, error: unknown) => void;
};

export type LimitQuestions = {
  // False when only the user can answer the question that is open in the terminal of this bot.
  readonly willClose: (bot: number) => boolean;
  readonly start: () => void;
  readonly stop: () => void;
};

type Checked = { readonly refusedAtMilliseconds: number; readonly willClose: boolean; readonly uses: number; readonly atMilliseconds: number };
type Reading = { readonly seen: Seen; readonly uses: number };

const wasTyped = ({ session }: SessionBot, { limit }: Delivery): boolean => (session?.usedAtMilliseconds ?? -Infinity) >= (limit?.refusedAtMilliseconds ?? -Infinity);

// At a limit that ends in days, Claude Code opens a question, and nothing is typed while it is open.
// After the hour, the app closes that terminal and the bot opens again in the same conversation.
export function followLimitQuestions({ sight, queue, sessions, live, background, terminals, listed, isConnected, now, after, onChange, onSettled, onError }: LimitQuestionsOptions): LimitQuestions {
  const checks = new Map<number, Checked>();
  const running = new Set<number>();
  const reader = createTurnReader(now);
  let isStopped = false;
  let cancel: (() => void) | null = null;

  const usesOf = (session: Session) => sight.boxOf(session).uses;
  const change = (delivery: Delivery, event: DeliveryEvent) => queue.change(delivery.id, (saved, time) => afterEvent(saved, event, time), now());

  // A click of "Try now" and the answer of another bot don't bring the close forward.
  const isAfterTheHour = ({ limit }: Delivery) => {
    const until = limit?.untilMilliseconds ?? null;
    return until !== null && now() >= Math.max(until, sight.awakeSince?.() ?? -Infinity) + graceMilliseconds;
  };

  async function isStillTheLimit(bot: SessionBot, delivery: Delivery): Promise<boolean> {
    const conversations = sight.programs.get(bot.agent)?.conversations;
    const { text: mark = "", sendingAtMilliseconds = 0 } = delivery.marks.at(-1) ?? {};
    if (!conversations) return false;
    const read = await reader.read({ bot: bot.id, delivery: delivery.id, mark, folder: bot.folder, conversations, find: () => conversations.find(bot.folder, mark, sendingAtMilliseconds) });
    if (read?.conversation !== bot.session?.conversation || read?.turn.kind !== "failed") return false;
    const { limit, hasGoneOn, atMilliseconds } = read.turn;
    return limit !== undefined && !hasGoneOn && atMilliseconds === delivery.limit?.refusedAtMilliseconds && isLastTurn(read.entries, mark);
  }

  // Everything is read again here. What can't be known is a doubt, and in doubt the question stays.
  async function readQuestion(bot: SessionBot, known: Session, delivery: Delivery): Promise<Reading | null> {
    const agent = sight.programs.get(bot.agent)?.agent;
    const uses = usesOf(known);
    if (!agent?.isLimitQuestion || wasTyped(bot, delivery) || !(await isStillTheLimit(bot, delivery))) return null;
    await background.lookNow(bot.id);
    const works = background.viewOf(bot.id, bot.session?.id ?? null);
    if (works.kind !== "known" || works.total > 0) return null;
    const screen = await terminals.screen(known.address);
    const terminal = await terminals.read(known.address);
    const seen = seenIn({ ...sight, isAtRest: () => false }, bot, terminal);
    if (!agent.isLimitQuestion(screen) || !terminal?.isLive || !seen || seen.status !== "blocked" || terminal.status?.blockedKind === "permission") return null;
    return seen.terminal || seen.hasTypedText || seen.wasStopped || usesOf(known) !== uses ? null : { seen, uses };
  }

  async function close(bot: SessionBot, known: Session, { id }: Delivery, { seen, uses }: Reading): Promise<void> {
    const isAsked = queue.askToClose(bot.id, (line) => {
      const { open } = line;
      const present = sessions.bot(bot.id);
      if (open?.id !== id || !present || wasTyped(present, open) || usesOf(known) !== uses || !isAfterTheHour(open)) return null;
      const isItsTurn = chooseDelivery(line, { ...seen, status: "done" }, "", now()).claimed?.delivery.id === id;
      return isItsTurn ? afterEvent(open, { kind: "questionClosing", session: seen.session }, now()) : null;
    }, now());
    if (!isAsked) return;
    await live.closeOfChange(bot.id, seen.session);
    await live.look(bot.id);
    onSettled(bot.id);
  }

  // The server stopped after it saved that it would close, or hc didn't close. It is one try, so the question stays.
  async function followClosing(bot: SessionBot, delivery: Delivery): Promise<void> {
    const session = bot.session;
    if (session?.id !== delivery.session) {
      if (live.stateOf(bot.id, terminalOf(bot, listed()))?.kind === "notStarted") await live.turnOffAtLimit(bot.id);
      return;
    }
    const terminal = session?.terminal ? await terminals.read(session.terminal.address) : null;
    if (session?.terminal && isSameTerminal(terminal, session.terminal) && terminal.isLive) change(delivery, { kind: "questionLeft" });
  }

  function isChecked(bot: number, { limit }: Delivery, uses: number, isTime: boolean): boolean {
    const last = checks.get(bot);
    if (!last || last.refusedAtMilliseconds !== limit?.refusedAtMilliseconds || last.uses !== uses) return false;
    return now() - last.atMilliseconds < checkAgain && !(isTime && last.willClose);
  }

  async function look(id: number, delivery: Delivery): Promise<void> {
    const bot = sessions.bot(id);
    const { limit } = delivery;
    if (!bot?.isOn || !limit || !isWaitingAtLimit(delivery)) return;
    if (limit.question?.state === "closing" && limit.question.session === delivery.session) return followClosing(bot, delivery);
    const known = bot.session?.terminal;
    if (!known || bot.session?.id !== delivery.session || terminalOf(bot, listed())?.status?.state !== "blocked") return void checks.delete(id);
    const uses = usesOf(known);
    const isTime = isAfterTheHour(delivery);
    if (isChecked(id, delivery, uses, isTime)) return;
    const save = (willClose: boolean) => checks.set(id, { refusedAtMilliseconds: limit.refusedAtMilliseconds, willClose, uses, atMilliseconds: now() });
    save(false);
    const reading = limit.untilMilliseconds === null || limit.question ? null : await readQuestion(bot, known, delivery);
    if (isStopped) return;
    save(reading !== null);
    if (reading && isTime) await close(bot, known, delivery, reading);
  }

  function tryLook(bot: number, delivery: Delivery): void {
    if (running.has(bot)) return;
    running.add(bot);
    const before = checks.get(bot)?.willClose;
    void look(bot, delivery).catch((error: unknown) => {
      if (!isStopped) onError(bot, error);
    }).then(() => {
      running.delete(bot);
      if (!isStopped && checks.get(bot)?.willClose !== before) onChange();
    });
  }

  function lookAtAll(): void {
    if (isStopped) return;
    cancel = after(lookInterval, lookAtAll);
    if (!isConnected()) return;
    try {
      const open = queue.atLimit();
      [...checks.keys()].filter((bot) => !open.some((one) => one.bot === bot)).forEach((bot) => checks.delete(bot));
      open.forEach(({ bot, delivery }) => tryLook(bot, delivery));
    } catch (error) {
      onError(0, error);
    }
  }

  return {
    willClose: (bot) => running.has(bot) || (checks.get(bot)?.willClose ?? true),
    start: lookAtAll,
    stop: () => {
      isStopped = true;
      cancel?.();
    },
  };
}
