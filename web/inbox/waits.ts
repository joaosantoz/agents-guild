import type { InboxLineView } from "../../contract/inbox.ts";

// Some lines tell something and ask for nothing: a limit of an agent ends by itself, and turning others off is part of the work of a bot with that permission.
export const asksUser = (line: Pick<InboxLineView, "kind"> & { readonly reason?: unknown }): boolean => line.kind !== "limit" && !(line.kind === "off" && line.reason === "stopped by a bot");

export function waitsText(count: number): string | null {
  if (count === 0) return null;
  return count === 1 ? "1 waits for you" : `${count} wait for you`;
}
