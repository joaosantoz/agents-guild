import type { History } from "./model.ts";

export type Move = "end" | "keepLine" | "offer" | "stay";

function hasOlderNow(previous: History | null | undefined, next: History | null): boolean {
  return Boolean(previous?.messages.length) && next?.messages[0]?.id !== previous?.messages[0]?.id;
}

export function moveAfter(previous: History | null | undefined, next: History | null, isAtEnd: boolean): Move {
  if (next?.room !== previous?.room) return "end";
  if (previous?.isLoaded && !next?.isLoaded) return "end";
  if (next?.hasNewer || previous?.hasNewer) return hasOlderNow(previous, next) ? "keepLine" : "stay";
  const addedBelow = next?.messages.at(-1)?.id !== previous?.messages.at(-1)?.id;
  const addedAbove = previous?.messages.length && next?.messages[0]?.id !== previous.messages[0]?.id;
  if (addedAbove && !addedBelow) return "keepLine";
  if (!addedBelow) return "stay";
  return isAtEnd ? "end" : "offer";
}
