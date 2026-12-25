import type { LaterTextStore, LaterWait, Settled } from "../ports/later-texts.ts";
import type { SessionStore } from "../ports/sessions.ts";
import type { Terminal } from "../ports/terminals.ts";
import type { BackgroundFollower } from "./background.ts";
import { type LaterTurn, laterTurnsOf } from "./later-turns.ts";
import { isSameTerminal } from "./rules.ts";
import type { TeamProgram } from "./sessions.ts";
import { hasStopped, isTurnOver, type Stillness } from "./turn-end.ts";
import { createTurnReader, type ReadTurn } from "./turn-reader.ts";

const lookInterval = 5000;
const soon = 1000;
const longestReading = 12_000;

export const mostLaterTexts = 10;

export const textOfLastLater = (bot: string): string => `This was the last of the ${mostLaterTexts} later texts that ${bot} can add to one answer. The next ones are only in the conversation of ${bot}. A question to the user still goes to the Inbox.`;

export type LaterTextsOptions = {
  readonly store: LaterTextStore;
  readonly sessions: Pick<SessionStore, "bot">;
  readonly programs: ReadonlyMap<string, Pick<TeamProgram, "conversations">>;
  readonly background: Pick<BackgroundFollower, "viewOf" | "isAtRest">;
  readonly terminals: () => readonly Terminal[];
  readonly isConnected: () => boolean;
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onSettled: () => void;
  readonly onError: (bot: number, error: unknown) => void;
};

export type LaterTexts = { readonly start: () => void; readonly stop: () => void };

type Seen = { readonly isOver: (later: LaterTurn) => boolean; readonly isAtEnd: boolean; readonly running: readonly string[] };

function settledBy({ id, isOfAnswer, turn }: LaterTurn, delivery: number, ended: readonly string[]): Settled {
  const later = isOfAnswer && turn.kind === "finished" ? { turn: id, text: turn.answer, works: turn.works ?? [] } : null;
  return { delivery, ended, later };
}

// A subagent that receives another message works again with the same identifier. Its earlier ends, in the turn of the answer or in a turn already saved, say nothing about the work that is open now.
export function turnsAfter(known: string | undefined, turns: readonly LaterTurn[]): readonly LaterTurn[] {
  return turns.slice(turns.findIndex(({ id }) => id === known) + 1);
}

// A work without a turn stops waiting only when no turn can still begin with its end.
export function settledIn({ delivery, open }: LaterWait, turns: readonly LaterTurn[], { isOver, isAtEnd, running }: Seen): readonly Settled[] {
  const told = turns.map((later) => ({ later, ended: later.works.filter((work) => open.includes(work)) })).filter(({ ended }) => ended.length > 0);
  const over = told.filter(({ later }) => isOver(later));
  const kept = [...running, ...told.flatMap(({ ended }) => ended)];
  const without = isAtEnd ? open.filter((work) => !kept.includes(work)) : [];
  return [...over.map(({ later, ended }) => settledBy(later, delivery, ended)), ...(without.length ? [{ delivery, ended: without, later: null }] : [])];
}

export function followLaterTexts({ store, sessions, programs, background, terminals, isConnected, now, after, onSettled, onError }: LaterTextsOptions): LaterTexts {
  const reader = createTurnReader(now);
  const reading = new Set<number>();
  const failing = new Set<number>();
  let followed: readonly number[] = [];
  let isStopped = false;
  let cancel: (() => void) | null = null;

  function runningIn({ bot, session, isSessionOpen }: LaterWait): readonly string[] | null {
    if (!isSessionOpen) return [];
    const view = background.viewOf(bot, session);
    return view.kind === "known" ? view.keys : null;
  }

  function stillnessOf({ bot, session }: LaterWait, { changedAtMilliseconds }: ReadTurn): Stillness {
    const saved = sessions.bot(bot)?.session;
    const known = saved?.id === session && isConnected() ? saved.terminal : null;
    const terminal = known ? terminals().find((one) => isSameTerminal(one, known)) : undefined;
    const status = background.isAtRest(bot, session) ? "done" : (terminal?.status?.state ?? null);
    return { status: terminal ? status : null, statusChangedAtMilliseconds: terminal?.statusChangedAtMilliseconds ?? now(), conversationChangedAtMilliseconds: changedAtMilliseconds };
  }

  async function readWait({ delivery, bot, agent, folder, mark, sendingAtMilliseconds }: LaterWait): Promise<ReadTurn | null> {
    const conversations = programs.get(agent)?.conversations;
    return conversations ? reader.read({ delivery, bot, mark, folder, conversations, isOfRoom: true, find: () => conversations.find(folder, mark, sendingAtMilliseconds) }) : null;
  }

  // Returns true when the bot is stopped and a turn may be over in a moment.
  async function look(wait: LaterWait, running: readonly string[]): Promise<boolean> {
    const read = await readWait(wait);
    if (isStopped) return false;
    const isSameConversation = read !== null && read.conversation === wait.conversation;
    const still = isSameConversation && wait.isSessionOpen ? stillnessOf(wait, read) : null;
    const turns = isSameConversation ? turnsAfter(wait.lastTurn ?? read.entries[0]?.id, laterTurnsOf(read.entries, wait.works)) : [];
    const settled = settledIn(wait, turns, {
      isOver: ({ isLast, turn }) => !isLast || !still || isTurnOver(turn, still, now()),
      isAtEnd: !still || isTurnOver({ kind: "open" }, still, now()),
      running: still ? running : [],
    });
    settled.forEach((one) => store.settle(one, now()));
    if (settled.length) onSettled();
    return still !== null && hasStopped(still.status);
  }

  async function tryLook(wait: LaterWait, running: readonly string[]): Promise<boolean> {
    reading.add(wait.delivery);
    try {
      const isSoon = await look(wait, running);
      failing.delete(wait.delivery);
      return isSoon;
    } catch (error) {
      if (!isStopped && !failing.has(wait.delivery)) onError(wait.bot, error);
      failing.add(wait.delivery);
      return false;
    } finally {
      reading.delete(wait.delivery);
    }
  }

  // A reading that takes too long goes on alone, so one bot can't stop the texts of the others.
  function inTime(work: Promise<boolean>): Promise<boolean> {
    const { promise, resolve } = Promise.withResolvers<boolean>();
    const cancelLimit = after(longestReading, () => resolve(false));
    return Promise.race([work, promise]).finally(cancelLimit);
  }

  function pending(): readonly { readonly wait: LaterWait; readonly running: readonly string[] }[] {
    return store.waiting().flatMap((wait) => {
      const running = runningIn(wait);
      return running && wait.open.some((work) => !running.includes(work)) ? [{ wait, running }] : [];
    });
  }

  async function lookAtAll(): Promise<void> {
    let isSoon = false;
    try {
      const found = pending();
      const bots = [...new Set(found.map(({ wait }) => wait.bot))];
      new Set([...followed, ...bots]).forEach((bot) => reader.keepOnly(bot, found.map(({ wait }) => wait.delivery)));
      followed = bots;
      const looks = found.filter(({ wait }) => !reading.has(wait.delivery)).map(({ wait, running }) => inTime(tryLook(wait, running)));
      isSoon = (await Promise.all(looks)).includes(true);
    } catch (error) {
      onError(0, error);
    }
    if (!isStopped) cancel = after(isSoon ? soon : lookInterval, () => void lookAtAll());
  }

  return {
    start: () => void lookAtAll(),
    stop: () => {
      isStopped = true;
      cancel?.();
    },
  };
}
