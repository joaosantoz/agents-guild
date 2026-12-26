import type { LaterTextStore, LaterWait, Settled } from "../ports/later-texts.ts";
import type { SessionStore } from "../ports/sessions.ts";
import type { Terminal } from "../ports/terminals.ts";
import type { BackgroundFollower } from "./background.ts";
import { createFollower } from "./follower.ts";
import { type LaterTurn, laterTurnsOf } from "./later-turns.ts";
import type { TeamProgram } from "./sessions.ts";
import { stillnessIn } from "./stillness.ts";
import { hasStopped, isTurnOver } from "./turn-end.ts";
import { createTurnReader, type ReadTurn } from "./turn-reader.ts";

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
  const stillnessOf = stillnessIn({ sessions, background, terminals, isConnected, now });
  let isStopped = false;

  function runningIn({ bot, session, isSessionOpen }: LaterWait): readonly string[] | null {
    if (!isSessionOpen) return [];
    const view = background.viewOf(bot, session);
    return view.kind === "known" ? view.keys : null;
  }

  async function readWait({ delivery, bot, agent, folder, mark, sendingAtMilliseconds, conversation }: LaterWait): Promise<ReadTurn | null> {
    const conversations = programs.get(agent)?.conversations;
    return conversations ? reader.read({ delivery, bot, mark, folder, conversations, isOfRoom: true, find: () => conversations.find(folder, mark, sendingAtMilliseconds, conversation) }) : null;
  }

  // Returns true when the bot is stopped and a turn may be over in a moment.
  async function look(wait: LaterWait, running: readonly string[]): Promise<boolean> {
    const read = await readWait(wait);
    if (isStopped) return false;
    const isSameConversation = read !== null && read.conversation === wait.conversation;
    const still = isSameConversation && wait.isSessionOpen ? stillnessOf(wait, read.changedAtMilliseconds) : null;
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

  function pending(): readonly { readonly wait: LaterWait; readonly running: readonly string[] }[] {
    return store.waiting().flatMap((wait) => {
      const running = runningIn(wait);
      return running && wait.open.some((work) => !running.includes(work)) ? [{ wait, running }] : [];
    });
  }

  const follower = createFollower({
    pending,
    keyOf: ({ wait }) => wait.delivery,
    botOf: ({ wait }) => wait.bot,
    keepOnly: reader.keepOnly,
    look: ({ wait, running }) => look(wait, running),
    after,
    onError,
  });

  return {
    start: follower.start,
    stop: () => {
      isStopped = true;
      follower.stop();
    },
  };
}
