import { type GoOn, type GoOnView, runReasons } from "../ports/runs.ts";
import { hasTooManyWaits, problemToLetGo } from "./bot-starts.ts";
import { problemWithWait } from "./card-waits.ts";
import { runText } from "./run-text.ts";

const whyNotSaved = {
  itself: "a card can't wait for itself",
  waitedNotFound: "it isn't on the board anymore",
  tooMany: "the list of this card is full",
  circle: "it waits for this card",
} as const;

function problemWithStart({ start: { card, presenceOf }, asBot, bot, nowMilliseconds }: GoOnView): string | null {
  if (card.bot !== bot) return "the card was given to another bot";
  if (presenceOf(bot) !== "present") return "the bot is being removed";
  if (!card.approval) return "the card has no approval";
  // The new run receives the texts of now, also when the user started the first one.
  if (card.approval.changedSince.length) return "the card changed after its approval";
  return asBot && problemToLetGo({ view: asBot, startChange: Number.MAX_SAFE_INTEGER, nowMilliseconds });
}

// What comes after a result that waits for another card. Null leaves a plain wait: the card left Doing, or waited too many times.
export function goOn(view: GoOnView, team: string): GoOn | null {
  const { start, asBot, endedRuns, wait } = view;
  const { card, cardPrefix, history, nameOf, nextRun, check, lastCheck } = start;
  if (card.place !== "doing" || hasTooManyWaits(endedRuns)) return null;
  const waited = `${cardPrefix}-${wait.number}`;
  const refused = (why: string): GoOn => ({ kind: "refused", end: { state: "interrupted", reason: `${runReasons.waitNotSaved}, ${waited}: ${why}`, by: "app" } });
  const problem = problemWithWait(wait);
  if (problem) return refused(whyNotSaved[problem]);
  const why = problemWithStart(view);
  if (why) return refused(why);
  const text = runText({
    team, key: `${cardPrefix}-${card.number}`, run: nextRun, card, history, nameOf, lastCheck, allowsWorktree: check?.allowsWorktree ?? false, waitedFor: waited,
    start: asBot && { starter: asBot.starter, isItself: asBot.starter === card.bot, approvedBy: card.approval?.author ?? { kind: "app" } },
  });
  return text === null ? refused("the card is too long") : { kind: "goOn", text, check: check?.id ?? null, adds: !wait.isInList };
}
