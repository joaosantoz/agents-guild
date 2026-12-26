import type { Entry } from "../ports/conversations.ts";
import type { Ending, ResultStore, ResultWait } from "../ports/results.ts";
import type { SessionStore } from "../ports/sessions.ts";
import { createFollower, type Follower } from "./follower.ts";
import { goOn } from "./go-on.ts";
import { effectOf } from "./run-results.ts";
import type { TeamProgram } from "./sessions.ts";
import { stillnessIn, type StillnessOptions } from "./stillness.ts";
import { hasStopped, isTurnOver, type Stillness } from "./turn-end.ts";
import { createTurnReader } from "./turn-reader.ts";
import { allMarksIn, turnOfReceipt } from "./turn.ts";

const searchedWhileWorking = 60_000;

export const dropReasons = {
  notFound: "the output of the command wasn't found in the conversation",
  failed: "the turn failed",
  stopped: "the turn was interrupted",
  open: "the turn has no end",
  delivery: "the message of that turn didn't finish",
} as const;

export type ResultTurnsOptions = StillnessOptions & {
  readonly sessions: Pick<SessionStore, "lastConversation">;
  readonly store: Pick<ResultStore, "waitingResults" | "marksAfterResult" | "settleResult">;
  readonly team: string;
  readonly programs: ReadonlyMap<string, Pick<TeamProgram, "conversations">>;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onSettled: () => void;
  readonly onError: (bot: number, error: unknown) => void;
};

type Seen = { readonly entries: readonly Entry[] | null; readonly still: Stillness | null; readonly later: readonly string[]; readonly laterMarks: readonly string[]; readonly now: number };

const dropped = (reason: keyof typeof dropReasons): Ending => ({ kind: "dropped", reason: dropReasons[reason] });

// The end of the delivery is saved first, because it may end the run, and because its answer may ask the user the same thing.
const isDeliveryOpen = ({ delivery }: Pick<ResultWait, "delivery">): boolean => delivery?.state === "arrived" || delivery?.state === "sending";

export function endingInTurn(wait: Pick<ResultWait, "receipt" | "delivery">, { entries, still, later, laterMarks, now }: Seen): Ending | null {
  const { turn, receipts, isPast } = turnOfReceipt(entries ?? [], wait.receipt, (mark) => laterMarks.includes(mark));
  if (turn.kind === "absent") return !still || isTurnOver({ kind: "open" }, still, now) ? dropped("notFound") : null;
  if (!isPast && still && !isTurnOver(turn, still, now)) return null;
  if (turn.kind !== "finished") return dropped(turn.kind);
  if (receipts.some((receipt) => later.includes(receipt))) return { kind: "replaced" };
  return isDeliveryOpen(wait) ? null : { kind: "counted", answer: turn.answer };
}

// For an agent whose conversation doesn't show the output of its commands.
export function endingWithDelivery({ delivery }: Pick<ResultWait, "delivery">, isLast: boolean): Ending | null {
  if (delivery?.state === "finished") return isLast ? { kind: "counted", answer: null } : { kind: "replaced" };
  return delivery && ["failed", "interrupted", "cancelled"].includes(delivery.state) ? dropped("delivery") : null;
}

export function followResults({ store, team, programs, after, onSettled, onError, ...sight }: ResultTurnsOptions): Follower {
  const { now } = sight;
  const reader = createTurnReader(now);
  const stillnessOf = stillnessIn(sight);
  let isStopped = false;

  // A result can be saved while the conversation is read, so the later ones are asked again after the reading.
  const laterThan = (wait: ResultWait) => store.waitingResults().filter((other) => other.run === wait.run && other.id > wait.id);

  async function endingOf(wait: ResultWait): Promise<{ readonly ending: Ending | null; readonly isSoon: boolean }> {
    const { id, bot, folder, receipt, givenAtMilliseconds } = wait;
    const conversations = programs.get(wait.agent)?.conversations;
    const findReceipt = conversations?.findReceipt;
    if (!findReceipt) return { ending: endingWithDelivery(wait, !laterThan(wait).some(({ delivery }) => delivery?.id === wait.delivery?.id)), isSoon: false };
    const seen = wait.isSessionOpen ? stillnessOf(wait, givenAtMilliseconds) : null;
    const isSoon = seen !== null && hasStopped(seen.status);
    const mayFind = !seen || isSoon || reader.isFollowing(id) || now() - givenAtMilliseconds < searchedWhileWorking;
    if (!mayFind) return { ending: null, isSoon };
    const read = await reader.read({ delivery: id, bot, mark: receipt, folder, conversations, find: () => findReceipt(folder, receipt, givenAtMilliseconds, sight.sessions.lastConversation(bot)) });
    const still = seen && read ? stillnessOf(wait, read.changedAtMilliseconds) : seen;
    const marks = allMarksIn(read?.entries ?? []);
    const laterMarks = marks.length ? store.marksAfterResult(id, marks) : [];
    return { ending: endingInTurn(wait, { entries: read?.entries ?? null, still, later: laterThan(wait).map((other) => other.receipt), laterMarks, now: now() }), isSoon };
  }

  async function look(wait: ResultWait): Promise<boolean> {
    const { ending, isSoon } = await endingOf(wait);
    if (isStopped) return false;
    if (!ending) return isSoon;
    store.settleResult(wait.id, ending, effectOf, (view) => goOn(view, team), now());
    onSettled();
    return false;
  }

  const follower = createFollower({
    pending: store.waitingResults,
    keyOf: ({ id }) => id,
    botOf: ({ bot }) => bot,
    keepOnly: reader.keepOnly,
    look,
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
