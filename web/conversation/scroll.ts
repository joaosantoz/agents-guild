import type { Conversation } from "./model.ts";
import { shownOf } from "./text.ts";

export type Move = "end" | "keepLine" | "offer" | "stay";

const lastShown = (conversation: Conversation | null | undefined) => conversation?.entries.findLast((entry) => shownOf([entry], "", 0).some(({ kind }) => kind === "said"))?.id;

export function moveAfter(previous: Conversation | null | undefined, next: Conversation | null, isAtEnd: boolean): Move {
  const isOther = next?.bot !== previous?.bot || next?.replacements !== previous?.replacements;
  if (isOther) return "end";
  if (next?.part !== previous?.part) return next?.found ? "stay" : "end";
  const isSameEnd = next?.entries.at(-1)?.id === previous?.entries.at(-1)?.id;
  // An older part can bring the first text above a turn that had only steps.
  const addedBelow = !isSameEnd && lastShown(next) !== lastShown(previous);
  const addedAbove = previous?.entries.length && next?.entries[0]?.id !== previous.entries[0]?.id;
  if (addedAbove && !addedBelow) return "keepLine";
  // What comes after an old part enters below what is read.
  if (previous?.hasNewer) return "stay";
  if (isSameEnd) return "stay";
  if (isAtEnd) return "end";
  return addedBelow ? "offer" : "stay";
}

type Press = { readonly key: string; readonly shiftKey: boolean; readonly altKey: boolean; readonly ctrlKey: boolean; readonly metaKey: boolean; readonly defaultPrevented: boolean; readonly target: unknown };

const hasOwnKeys = (target: unknown): boolean => typeof target === "object" && target !== null && "closest" in target && typeof target.closest === "function" && Boolean(target.closest("input, textarea, select, [contenteditable]"));

// The keys with which the browser scrolls a list to its beginning. In a field they move the cursor.
export function goesToStart({ key, shiftKey, altKey, ctrlKey, metaKey, defaultPrevented, target }: Press): boolean {
  if (defaultPrevented || shiftKey || altKey || hasOwnKeys(target)) return false;
  return key === "Home" ? !metaKey : key === "ArrowUp" && metaKey && !ctrlKey;
}

export function goesToLast({ key, shiftKey, altKey, ctrlKey, metaKey, defaultPrevented, target }: Press): boolean {
  if (defaultPrevented || shiftKey || altKey || hasOwnKeys(target)) return false;
  return key === "End" ? !metaKey : key === "ArrowDown" && metaKey && !ctrlKey;
}
