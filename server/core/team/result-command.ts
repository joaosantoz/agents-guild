import type { BoardStore } from "../ports/board.ts";
import { receiptStart } from "../ports/conversations.ts";
import type { OtherRun, ResultKind } from "../ports/results.ts";
import { reasonOfText } from "./board-command.ts";
import type { CheckWorktrees, WorktreeRefusal } from "./check-worktrees.ts";
import type { AnsweredRefusal, AskedWorktree, createResults, ResultRefusal } from "./run-results.ts";

export type ResultAction = { readonly kind: "giveResult"; readonly card: string; readonly run: number; readonly result: ResultKind; readonly text: string; readonly worktree: string | null; readonly waitsFor: string | null };

export type AnsweredAction = { readonly kind: "closeQuestion"; readonly card: string; readonly run: number };

export type ResultAnswer = { readonly kind: "questionClosed"; readonly card: string } | { readonly kind: "resultSaved"; readonly receipt: string } | { readonly kind: "refused"; readonly reason: string };

// The reason says no number of a run, so that a bot doesn't try numbers. The one exception is the open run of its own card.
function openRunText(open: OtherRun | null, card: string): string {
  if (!open) return "";
  if (open.isInCheck) return ` ${card} has the open run ${open.id}, and the app is checking its result.`;
  const use = `use --run ${open.id}.`;
  return open.wasSent ? ` ${card} has the open run ${open.id}: ${use}` : ` ${card} has the open run ${open.id}, whose message still waits in your queue. End your turn to receive it, and then ${use}`;
}
const optionReasons = {
  worktreeNotAllowed: "The user didn't allow a worktree for the Check of this card, so --worktree isn't accepted. Without it, the Check looks at your folder.",
  worktreeOnlyWithDone: "--worktree is only for done.",
  cardOnlyWithWaiting: "--card is only for waiting.",
  waitsForItself: "A card can't wait for itself.",
  waitedNotFound: "The card after --card isn't on the board of your project.",
  waitedIsDone: "The card after --card is already done, so you can go on now.",
  waitsForTooMany: "This card already waits for as many cards as it can.",
  waitsInCircle: "The card after --card waits for this one, so neither of them could go on.",
  badPath: "The path of the worktree has to be the whole path, without a line break or a character that doesn't show.",
  worktreeNotFound: "The folder of this worktree isn't there.",
  notAWorktree: "The app couldn't confirm that this folder is a worktree of the repository of your folder. Look at the list with: git worktree list",
  worktreeOfOtherBot: "This is the folder of another bot, is inside it or contains it. Use a worktree outside the folders of the other bots.",
  worktreeWithTeamData: "This folder has the data of the app, or is inside it.",
} as const;

function reasonOf(refusal: Exclude<ResultRefusal, { readonly kind: "lookAtWorktree" }> | WorktreeRefusal, card: string): string {
  if (refusal.kind === "textRefused") return reasonOfText(refusal);
  if (refusal.kind === "runEnded") return `This run of ${card} has already ended, so it takes no more results.${openRunText(refusal.openRun, card)}`;
  if (refusal.kind === "runInCheck") return `The app has your result for ${card} and is checking it, so this run takes no more results now.`;
  if (refusal.kind === "noOpenMessage") return "The app has no open message to you, so it can't tell which turn gives this result.";
  if (refusal.kind !== "notYourRun") return optionReasons[refusal.kind];
  return `This isn't a run of ${card} that you received. Copy the command from the message of the app about this card.`;
}

const answeredReasons = {
  notAsking: (card: string) => `${card} doesn't ask the user anything now. An answer that the user gives in the card comes to you in a message of the app.`,
  checkAsks: (card: string) => `${card} waits for the user because of its Check, and not because of a question.`,
  notWritten: () => "The app has no message of the user that reached you after the question. A message of a bot or of the app isn't an answer of the user. The app doesn't see what the user types in your terminal: then the user has to answer in the card.",
  resultGiven: (card: string) => `You already gave a newer result for ${card}, and it counts when your turn ends.`,
} as const;

const reasonOfAnswered = (refusal: Exclude<AnsweredRefusal, { readonly kind: "alreadyClosed" }>, card: string): string =>
  refusal.kind === "notYourRun" || refusal.kind === "runEnded" ? reasonOf(refusal, card) : answeredReasons[refusal.kind](card);

function numberIn(key: string, cardPrefix: string): number | null {
  const [, prefix, digits] = /^(?:(.+)-)?([1-9]\d{0,14})$/.exec(key) ?? [];
  return digits !== undefined && (prefix === undefined || prefix.toLowerCase() === cardPrefix.toLowerCase()) ? Number(digits) : null;
}

export function createAnsweredCommand(store: Pick<BoardStore, "placeOf">, results: Pick<ReturnType<typeof createResults>, "closeAnswered">) {
  return (session: number, { card, run }: AnsweredAction): ResultAnswer | null => {
    const place = store.placeOf(session);
    if (!place) return null;
    const number = numberIn(card, place.cardPrefix);
    const closed = number === null ? ({ kind: "notYourRun" } as const) : results.closeAnswered({ session, card: number, run });
    if (closed.kind === "sessionEnded") return null;
    // The answer of the first command can get lost, so a second one in the same turn is right too.
    return closed.kind === "closed" || closed.kind === "alreadyClosed" ? { kind: "questionClosed", card: `${place.cardPrefix}-${number}` } : { kind: "refused", reason: `${reasonOfAnswered(closed, card)} Nothing was saved.` };
  };
}

export function createResultCommand(store: Pick<BoardStore, "placeOf">, results: Pick<ReturnType<typeof createResults>, "give">, worktrees: Pick<CheckWorktrees, "find">) {
  // The first look says whether this run may have a worktree, before git runs for it.
  async function give(session: number, request: Omit<Parameters<typeof results.give>[1], "worktree">, path: string | null) {
    const asked = (worktree: AskedWorktree | null) => results.give(session, { ...request, worktree });
    const given = asked(path === null ? null : { kind: "notLooked" });
    if (given.kind !== "lookAtWorktree" || path === null) return given;
    const found = await worktrees.find(given.base, path);
    return found.kind === "own" || found.kind === "worktree" ? asked(found) : found;
  }

  return async (session: number, { card, run, result, text, worktree, waitsFor }: ResultAction): Promise<ResultAnswer | null> => {
    const place = store.placeOf(session);
    if (!place) return null;
    const number = numberIn(card, place.cardPrefix);
    // No card has the number 0, so a key of another project isn't found.
    const waited = waitsFor === null ? null : (numberIn(waitsFor, place.cardPrefix) ?? 0);
    const given = number === null ? ({ kind: "notYourRun" } as const) : await give(session, { card: number, run, kind: result, text, waitsFor: waited }, worktree);
    if (given.kind === "sessionEnded" || given.kind === "lookAtWorktree") return null;
    return given.kind === "saved" ? { kind: "resultSaved", receipt: `${receiptStart}${given.receipt}` } : { kind: "refused", reason: `${reasonOf(given, card)} Nothing was saved.` };
  };
}
