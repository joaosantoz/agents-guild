import type { DatabaseSync } from "node:sqlite";
import type { LastWords } from "../../core/ports/works.ts";

export const longestInCard = 4000;
export const longestInLine = 300;

// What the bot answered in the turn that ended without a result. The final answer of each delivery is already a message.
export function lastWordsOf(database: DatabaseSync, delivery: unknown, longest: number): LastWords {
  if (typeof delivery !== "number") return { kind: "notKnown" };
  const row = database
    .prepare("select message.text, message.created_ms from delivery left join message on message.id = delivery.answer where delivery.id = ?")
    .get(delivery);
  if (typeof row?.["text"] !== "string") return { kind: "nothing" };
  const letters = Array.from(row["text"]);
  return { kind: "said", text: letters.slice(0, longest).join(""), atMilliseconds: Number(row["created_ms"]), isCut: letters.length > longest };
}
