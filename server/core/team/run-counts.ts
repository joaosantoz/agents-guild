import type { EndedRun } from "../ports/bot-starts.ts";
import { reasonTexts, stopTexts } from "../ports/deliveries.ts";

export const mostWaitsInARow = 5;
// From this failure in a row on, the texts say to ask for help first. No start is refused by it.
const failuresBeforeHelp = 2;

const failures: readonly string[] = ["failed", "interrupted", "not finished"];

// A turn that the user stopped, or a wait that the user gave up, is saved as ended by the app.
export const isEndedByUser = ({ endedBy, reason }: EndedRun): boolean => endedBy === "user" || [...stopTexts, reasonTexts.gaveUp].some((text) => reason === text || reason?.startsWith(`${text}: `));

// A crash of the computer or of hc says nothing about the work of the bot.
const counts = (run: EndedRun): boolean => run.hasBegun && !run.wasCut && !isEndedByUser(run);
const isFailure = (run: EndedRun): boolean => counts(run) && failures.includes(run.state);

// Only a run that is done, or a start of the user, begins the counts again. A wait isn't a failure, and a failure isn't a wait.
function sinceCleared(runs: readonly EndedRun[]): readonly EndedRun[] {
  const cleared = runs.findIndex(({ state, isStartedByUser }) => state === "done" || isStartedByUser);
  return cleared === -1 ? runs : runs.slice(0, cleared + 1);
}

export const hasTooManyWaits = (runs: readonly EndedRun[]): boolean => sinceCleared(runs).filter((run) => counts(run) && run.state === "waiting").length >= mostWaitsInARow;

// The failures in a row of a card, or null while they ask for no help.
export function failuresToSay(runs: readonly EndedRun[]): number | null {
  const inARow = sinceCleared(runs).filter(isFailure).length;
  return inARow >= failuresBeforeHelp ? inARow : null;
}

// Null too when the last run didn't fail.
export const failuresToTell = (runs: readonly EndedRun[]): number | null => (runs[0] && isFailure(runs[0]) ? failuresToSay(runs) : null);
