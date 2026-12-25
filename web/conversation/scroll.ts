import type { Conversation } from "./model.ts";
import { shownOf } from "./text.ts";

export type Move = "end" | "keepLine" | "offer" | "stay";

const lastShown = (conversation: Conversation | null | undefined) => conversation?.entries.findLast((entry) => shownOf([entry], "", 0).some(({ kind }) => kind === "said"))?.id;

export function moveAfter(previous: Conversation | null | undefined, next: Conversation | null, isAtEnd: boolean): Move {
  const isOther = next?.bot !== previous?.bot || next?.replacements !== previous?.replacements;
  if (isOther) return "end";
  const addedBelow = lastShown(next) !== lastShown(previous);
  const addedAbove = previous?.entries.length && next?.entries[0]?.id !== previous.entries[0]?.id;
  if (addedAbove && !addedBelow) return "keepLine";
  if (next?.entries.at(-1)?.id === previous?.entries.at(-1)?.id) return "stay";
  if (isAtEnd) return "end";
  return addedBelow ? "offer" : "stay";
}
