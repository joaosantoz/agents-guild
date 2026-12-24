import type { History } from "./model.ts";

export type Move = "end" | "keepLine" | "offer" | "stay";

export function moveAfter(previous: History | null | undefined, next: History | null, isAtEnd: boolean): Move {
  if (next?.room !== previous?.room) return "end";
  const addedBelow = next?.messages.at(-1)?.id !== previous?.messages.at(-1)?.id;
  const addedAbove = previous?.messages.length && next?.messages[0]?.id !== previous.messages[0]?.id;
  if (addedAbove && !addedBelow) return "keepLine";
  if (!addedBelow) return "stay";
  return isAtEnd ? "end" : "offer";
}
