import { type GoOn, type GoOnView, runReasons } from "../ports/runs.ts";
import { problemToLetGo } from "./bot-starts.ts";
import { problemWithWait } from "./card-waits.ts";
import { failuresToSay, hasTooManyWaits, mostWaitsInARow } from "./run-counts.ts";
import { runText } from "./run-text.ts";

const whyNotSaved = {
  itself: "a card can't wait for itself",
  waitedNotFound: "it isn't on the board anymore",
  tooMany: "the list of this card is full",
  circle: "it waits for this card",
} as const;

function problemWithStart({ start: { card, presenceOf }, asBot, bot }: GoOnView): string | null {
  if (card.bot !== bot) return "the card was given to another bot";
  if (presenceOf(bot) !== "present") return "the bot is being removed";
  if (!card.approval) return "the card has no approval";
  // The new run receives the texts of now, also when the user started the first one.
  if (card.approval.changedSince.length) return "the card changed after its approval";
  return asBot && problemToLetGo({ view: asBot, startChange: Number.MAX_SAFE_INTEGER });
}

// What comes after a result that waits for another card. Null leaves a plain wait, because the card left Doing.
export function goOn(view: GoOnView, team: string): GoOn | null {
  const { start, asBot, wait } = view;
  const { card, cardPrefix, history, nameOf, nextRun, check, lastCheck, endedRuns } = start;
  if (card.place !== "doing") return null;
  const waited = `${cardPrefix}-${wait.number}`;
  const refused = (why: string): GoOn => ({ kind: "refused", end: { state: "interrupted", reason: `${runReasons.waitNotSaved}, ${waited}: ${why}`, by: "app" } });
  if (hasTooManyWaits(endedRuns)) return refused(`the card stopped ${mostWaitsInARow} times to wait without being done, so only the user can start it now`);
  const problem = problemWithWait(wait);
  if (problem) return refused(whyNotSaved[problem]);
  const why = problemWithStart(view);
  if (why) return refused(why);
  const text = runText({
    team, key: `${cardPrefix}-${card.number}`, run: nextRun, card, history, nameOf, lastCheck, allowsWorktree: check?.allowsWorktree ?? false, waitedFor: waited, failures: failuresToSay(endedRuns),
    start: asBot && { starter: asBot.starter, isItself: asBot.starter === card.bot, approvedBy: card.approval?.author ?? { kind: "app" } },
  });
  return text === null ? refused("the card is too long") : { kind: "goOn", text, check: check?.id ?? null, adds: !wait.isInList };
}
