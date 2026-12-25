import type { ConversationEntry } from "../../contract/conversation.ts";
import type { BotQueue, OpenDelivery } from "../../contract/queue.ts";

export type Waiting = { readonly delivery: OpenDelivery; readonly text: string; readonly hasArrived: boolean };
export type Parted = { readonly entries: readonly ConversationEntry[]; readonly waiting: readonly Waiting[] };

// A message that arrived and failed on the way to its answer still has buttons, so it still waits. One of a limit has none only while the app tries.
const hasEnded = ({ state, waysOut, limit }: OpenDelivery): boolean => state === "arrived" && !waysOut.length && !limit;
const deliveryOf = (entry: ConversationEntry): number | null => ("delivery" in entry ? entry.delivery : null);

// A message that waits is at the end, with its buttons. One that arrived stays there until the conversation has it, so it never leaves the screen.
export function partedBy(entries: readonly ConversationEntry[], queue: BotQueue | null): Parted {
  const open = new Map((queue?.deliveries ?? []).map((delivery) => [delivery.id, delivery]));
  const known = new Map(entries.flatMap((entry) => ("delivery" in entry ? [[entry.delivery, entry]] : [])));
  const isWaiting = (entry: ConversationEntry) => {
    const delivery = open.get(deliveryOf(entry) ?? -1);
    return delivery !== undefined && !hasEnded(delivery);
  };
  const own = entries.filter((entry) => !isWaiting(entry)).map((entry) => ("state" in entry && open.get(entry.delivery)?.state === "arrived" && entry.state !== "arrived" ? { ...entry, state: "arrived" as const } : entry));
  const waiting = [...open.values()].filter((delivery) => !hasEnded(delivery) || !known.has(delivery.id)).map((delivery) => ({ delivery, text: known.get(delivery.id)?.text ?? delivery.text, hasArrived: hasEnded(delivery) }));
  return { entries: own, waiting };
}
