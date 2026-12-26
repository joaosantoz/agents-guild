import type { BoardStore } from "../ports/board.ts";
import { receiptStart } from "../ports/conversations.ts";
import type { ResultKind } from "../ports/results.ts";
import { reasonOfText } from "./board-command.ts";
import type { CheckWorktrees, WorktreeRefusal } from "./check-worktrees.ts";
import type { AskedWorktree, createResults, ResultRefusal } from "./run-results.ts";

export type ResultAction = { readonly kind: "giveResult"; readonly card: string; readonly run: number; readonly result: ResultKind; readonly text: string; readonly worktree: string | null };

export type ResultAnswer = { readonly kind: "resultSaved"; readonly receipt: string } | { readonly kind: "refused"; readonly reason: string };

// The reason never says the number of a run, because a bot could then try another one instead of the one that it received.
const worktreeReasons = {
  worktreeNotAllowed: "The user didn't allow a worktree for the Check of this card, so --worktree isn't accepted. Without it, the Check looks at your folder.",
  worktreeOnlyWithDone: "--worktree is only for done.",
  badPath: "The path of the worktree has to be the whole path, without a line break or a character that doesn't show.",
  worktreeNotFound: "The folder of this worktree isn't there.",
  notAWorktree: "The app couldn't confirm that this folder is a worktree of the repository of your folder. Look at the list with: git worktree list",
  worktreeOfOtherBot: "This is the folder of another bot, is inside it or contains it. Use a worktree outside the folders of the other bots.",
  worktreeWithTeamData: "This folder has the data of the app, or is inside it.",
} as const;

function reasonOf(refusal: Exclude<ResultRefusal, { readonly kind: "lookAtWorktree" }> | WorktreeRefusal, card: string): string {
  if (refusal.kind === "textRefused") return reasonOfText(refusal);
  if (refusal.kind === "runEnded") return `This run of ${card} has already ended, so it takes no more results.`;
  if (refusal.kind === "runInCheck") return `The app has your result for ${card} and is checking it, so this run takes no more results now.`;
  if (refusal.kind === "noOpenMessage") return "The app has no open message to you, so it can't tell which turn gives this result.";
  if (refusal.kind !== "notYourRun") return worktreeReasons[refusal.kind];
  return `This isn't a run of ${card} that you received. Copy the command from the message of the app about this card.`;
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

  return async (session: number, { card, run, result, text, worktree }: ResultAction): Promise<ResultAnswer | null> => {
    const place = store.placeOf(session);
    if (!place) return null;
    const [, prefix, digits] = /^(?:(.+)-)?([1-9]\d{0,14})$/.exec(card) ?? [];
    const isHere = digits !== undefined && (prefix === undefined || prefix.toLowerCase() === place.cardPrefix.toLowerCase());
    const given = isHere ? await give(session, { card: Number(digits), run, kind: result, text }, worktree) : ({ kind: "notYourRun" } as const);
    if (given.kind === "sessionEnded" || given.kind === "lookAtWorktree") return null;
    return given.kind === "saved" ? { kind: "resultSaved", receipt: `${receiptStart}${given.receipt}` } : { kind: "refused", reason: `${reasonOf(given, card)} Nothing was saved.` };
  };
}
