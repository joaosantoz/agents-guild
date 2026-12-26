import type { Card, CardView, CardWrite } from "../ports/board.ts";
import type { MessageProblem, RecordView, WaitReason } from "../ports/user-approvals.ts";
import { written } from "./card-writes.ts";
import { cardsNamedIn } from "./cards-text.ts";

export type RecordRefusal =
  | MessageProblem
  | { readonly kind: "mayNotRecord" | "alreadyWaits" | "userApproved" }
  | { readonly kind: "namesNotAll"; readonly numbers: readonly number[] }
  | { readonly kind: "stale"; readonly card: Card };

export type ConfirmRefusal = { readonly kind: "onlyUser" | "notWaiting" };

// People also write the key in small letters.
const keysOf = (text: string, cardPrefix: string) => cardsNamedIn([text.toLowerCase()], cardPrefix.toLowerCase());

// A question counts only if it is about one card and the answer names no other.
function isAboutCard(number: number, words: readonly number[], question: readonly number[]): boolean {
  return words.includes(number) || (words.length === 0 && question.length === 1 && question[0] === number);
}

export function decideRecord(view: RecordView, version: number): CardWrite | RecordRefusal {
  const { card, message, mayRecord, cardPrefix, changedAtMilliseconds, otherCards } = view;
  if (!mayRecord) return { kind: "mayNotRecord" };
  if (card.version !== version) return { kind: "stale", card };
  if ("kind" in message) return message;
  if (card.approval?.author.kind === "user" && !card.approval.changedSince.length) return { kind: "userApproved" };
  if (card.waitingApproval?.message === message.id) return { kind: "alreadyWaits" };
  const words = keysOf(message.text, cardPrefix);
  const needed = [card.number, ...otherCards];
  if (otherCards.length > 0 && !needed.every((number) => words.includes(number))) return { kind: "namesNotAll", numbers: needed };
  const waitsBecause: readonly WaitReason[] = [
    ...(message.writtenAtMilliseconds > changedAtMilliseconds ? [] : ["cardChanged" as const]),
    ...(isAboutCard(card.number, words, keysOf(message.question?.text ?? "", cardPrefix)) ? [] : ["noKey" as const]),
  ];
  const waits = waitsBecause.length > 0;
  return written(card, [{ field: "approval", previous: card.approval && "yes", value: waits ? "waits" : "recorded" }], { approval: waits ? "kept" : "given", record: { message, waitsBecause } });
}

export function confirmed({ card, caller }: CardView, change: number): CardWrite | ConfirmRefusal {
  if (caller.kind !== "user") return { kind: "onlyUser" };
  if (card.waitingApproval?.change !== change) return { kind: "notWaiting" };
  return written(card, [{ field: "approval", previous: card.approval && "yes", value: "yes" }], { approval: "given", confirms: change });
}
