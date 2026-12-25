import type { BoardStore } from "../ports/board.ts";
import { receiptStart } from "../ports/conversations.ts";
import type { ResultKind } from "../ports/results.ts";
import { reasonOfText } from "./board-command.ts";
import type { createResults, ResultRefusal } from "./run-results.ts";

export type ResultAction = { readonly kind: "giveResult"; readonly card: string; readonly run: number; readonly result: ResultKind; readonly text: string };

export type ResultAnswer = { readonly kind: "resultSaved"; readonly receipt: string } | { readonly kind: "refused"; readonly reason: string };

// The reason never says the number of a run, because a bot could then try another one instead of the one that it received.
function reasonOf(refusal: ResultRefusal, card: string): string {
  if (refusal.kind === "textRefused") return reasonOfText(refusal);
  if (refusal.kind === "runEnded") return `This run of ${card} has already ended, so it takes no more results.`;
  if (refusal.kind === "runInCheck") return `The app has your result for ${card} and is checking it, so this run takes no more results now.`;
  if (refusal.kind === "noOpenMessage") return "The app has no open message to you, so it can't tell which turn gives this result.";
  return `This isn't a run of ${card} that you received. Copy the command from the message of the app about this card.`;
}

export function createResultCommand(store: Pick<BoardStore, "placeOf">, results: Pick<ReturnType<typeof createResults>, "give">) {
  return (session: number, { card, run, result, text }: ResultAction): ResultAnswer | null => {
    const place = store.placeOf(session);
    if (!place) return null;
    const [, prefix, digits] = /^(?:(.+)-)?([1-9]\d{0,14})$/.exec(card) ?? [];
    const isHere = digits !== undefined && (prefix === undefined || prefix.toLowerCase() === place.cardPrefix.toLowerCase());
    const given = isHere ? results.give(session, { card: Number(digits), run, kind: result, text }) : ({ kind: "notYourRun" } as const);
    if (given.kind === "sessionEnded") return null;
    return given.kind === "saved" ? { kind: "resultSaved", receipt: `${receiptStart}${given.receipt}` } : { kind: "refused", reason: `${reasonOf(given, card)} Nothing was saved.` };
  };
}
