import type { InboxLineView } from "../../contract/inbox.ts";

// A limit of an agent ends by itself, so its line tells something and asks for nothing.
export const asksUser = (line: Pick<InboxLineView, "kind">): boolean => line.kind !== "limit";

export function waitsText(count: number): string | null {
  if (count === 0) return null;
  return count === 1 ? "1 waits for you" : `${count} wait for you`;
}
