import type { LaterTextStore, LaterWait, LimitedTurn, Settled } from "../ports/later-texts.ts";
import type { SessionStore } from "../ports/sessions.ts";
import type { Terminal } from "../ports/terminals.ts";
import type { BackgroundFollower } from "./background.ts";
import { createFollower } from "./follower.ts";
import { type LaterTurn, laterTurnsOf } from "./later-turns.ts";
import type { TeamProgram } from "./sessions.ts";
import { stillnessIn } from "./stillness.ts";
import { goOnAfterLimitText } from "./text.ts";
import { hasStopped, isTurnOver } from "./turn-end.ts";
import { createTurnReader, type ReadTurn } from "./turn-reader.ts";
import { graceMilliseconds } from "./usage-limits.ts";

export const mostLaterTexts = 10;

export const textOfLastLater = (bot: string): string => `This was the last of the ${mostLaterTexts} later texts that ${bot} can add to one answer. The next ones are only in the conversation of ${bot}. A question to the user still goes to the Inbox.`;

export type LaterTextsOptions = {
  readonly store: LaterTextStore;
  readonly sessions: Pick<SessionStore, "bot">;
  readonly programs: ReadonlyMap<string, Pick<TeamProgram, "conversations">>;
  readonly background: Pick<BackgroundFollower, "viewOf" | "isAtRest">;
  readonly terminals: () => readonly Terminal[];
  readonly isConnected: () => boolean;
  readonly awakeSince: () => number;
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onSettled: () => void;
  readonly onError: (bot: number, error: unknown) => void;
};

export type LaterTexts = { readonly start: () => void; readonly stop: () => void };

// "canGoOn" is null while nobody knows, as when the terminal of the bot opens again.
type Seen = { readonly isOver: (later: LaterTurn) => boolean; readonly isAtEnd: boolean; readonly running: readonly string[]; readonly canGoOn: (refusedAtMilliseconds: number) => boolean | null };

type Told = { readonly later: LaterTurn; readonly ended: readonly string[] };

export type Outcome = { readonly settled: readonly Settled[]; readonly limited: readonly LimitedTurn[] };

function settledBy({ id, isOfAnswer, turn }: LaterTurn, delivery: number, ended: readonly string[]): Settled {
  const later = isOfAnswer && turn.kind === "finished" ? { turn: id, text: turn.answer, works: turn.works ?? [] } : null;
  return { delivery, ended, later };
}

// A subagent that receives another message works again with the same identifier. Its earlier ends, in the turn of the answer or in a turn already saved, say nothing about the work that is open now.
export function turnsAfter(known: string | undefined, turns: readonly LaterTurn[]): readonly LaterTurn[] {
  return turns.slice(turns.findIndex(({ id }) => id === known) + 1);
}

function limitedBy({ delivery }: LaterWait, { later: { id, isOfAnswer, turn }, ended }: Told): LimitedTurn | null {
  if (turn.kind !== "failed" || !turn.limit || turn.atMilliseconds === undefined) return null;
  return { delivery, turn: id, works: ended, isOfAnswer, limit: turn.limit, refusedAtMilliseconds: turn.atMilliseconds };
}

// A work without a turn stops waiting only when no turn can still begin with its end. One whose turn stopped at a limit waits until the bot goes on.
export function outcomeIn(wait: LaterWait, turns: readonly LaterTurn[], { isOver, isAtEnd, running, canGoOn }: Seen): Outcome {
  const { delivery, open, sent } = wait;
  const told = turns.map((later) => ({ later, ended: later.works.filter((work) => open.includes(work)) })).filter(({ ended }) => ended.length > 0);
  // The end of a message to go on that left the queue ends its waits.
  const hasSent = ({ ended }: Told) => ended.every((work) => sent.includes(work));
  const over = told.filter(({ later }) => isOver(later)).map((one) => {
    const limited = limitedBy(wait, one);
    const isNext = limited !== null && one.later.isAtLimit && !hasSent(one);
    const goesOn = isNext ? canGoOn(limited.refusedAtMilliseconds) : false;
    return { ...one, limited: goesOn ? limited : null, waits: goesOn !== false || (limited !== null && hasSent(one)) };
  });
  const kept = [...running, ...told.flatMap(({ ended }) => ended)];
  const without = isAtEnd ? open.filter((work) => !kept.includes(work)) : [];
  return {
    settled: [...over.filter(({ waits }) => !waits).map(({ later, ended }) => settledBy(later, delivery, ended)), ...(without.length ? [{ delivery, ended: without, later: null }] : [])],
    limited: over.flatMap(({ limited }) => limited ?? []),
  };
}

export function followLaterTexts({ store, sessions, programs, background, terminals, isConnected, awakeSince, now, after, onSettled, onError }: LaterTextsOptions): LaterTexts {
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

  // What the user decided after the limit wins: a Stop, a bot that is off, or another conversation.
  function canGoOn({ bot, conversation, isHeldByStop, lastStopAtMilliseconds }: LaterWait, refusedAtMilliseconds: number): boolean | null {
    const present = sessions.bot(bot);
    if (!present?.isOn || isHeldByStop || (lastStopAtMilliseconds ?? -Infinity) >= refusedAtMilliseconds) return false;
    return present.session && present.session.conversation === conversation;
  }

  // Returns true when something was saved. The agent goes on by itself just after the hour, so the app waits longer.
  function follow(turn: LimitedTurn, isAsked: boolean): boolean {
    const saved = store.refused(turn);
    const { limit: { untilMilliseconds }, refusedAtMilliseconds } = turn;
    const next = saved === "over" ? -Infinity : Math.max(untilMilliseconds ?? refusedAtMilliseconds, awakeSince()) + graceMilliseconds;
    const hasAsked = !isAsked && now() >= next && store.goOn(turn, goOnAfterLimitText, now());
    return hasAsked || saved === "saved";
  }

  // Returns true when the bot is stopped and a turn may be over in a moment.
  async function look(wait: LaterWait, running: readonly string[]): Promise<boolean> {
    const read = await readWait(wait);
    if (isStopped) return false;
    const isSameConversation = read !== null && read.conversation === wait.conversation;
    const still = isSameConversation && wait.isSessionOpen ? stillnessOf(wait, read.changedAtMilliseconds) : null;
    const turns = isSameConversation ? turnsAfter(wait.lastTurn ?? read.entries[0]?.id, laterTurnsOf(read.entries, wait.works)) : [];
    const { settled, limited } = outcomeIn(wait, turns, {
      isOver: ({ isLast, isAtLimit, turn }) => {
        if (!(isLast || isAtLimit) || !still) return true;
        const isLimit = turn.kind === "failed" && turn.limit !== undefined;
        // The agent can ask what to do at its limit: that question doesn't hide how the turn ended.
        const seen = isLimit && !turn.hasGoneOn && still.status === "blocked" ? { ...still, status: "done" as const } : still;
        // An agent that goes on after a limit writes before it ends again.
        return isTurnOver(isLimit && turn.hasGoneOn ? { kind: "open" } : turn, seen, now());
      },
      isAtEnd: !still || isTurnOver({ kind: "open" }, still, now()),
      running: still ? running : [],
      canGoOn: (refusedAtMilliseconds) => canGoOn(wait, refusedAtMilliseconds),
    });
    settled.forEach((one) => store.settle(one, now()));
    const hasChanged = limited.map((turn) => follow(turn, turn.works.every((work) => wait.asked.includes(work)))).includes(true);
    if (settled.length || hasChanged) onSettled();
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
