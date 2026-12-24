import type { CardLabel } from "../../contract/board.ts";
import { mentioned } from "./mentions.ts";
import type { BoardRequests } from "./requests.ts";

const keysPerRead = 100;

type Box<Value> = { value: Value };

// The labels of the cards that the texts of a screen mention, read again when the texts or the board change.
export function createCardLabels(requests: Pick<BoardRequests, "labels">, box: <Value>(value: Value) => Box<Value>) {
  const labels = box<ReadonlyMap<string, CardLabel>>(new Map());
  let latest = 0;

  async function read(keys: readonly string[]): Promise<void> {
    latest += 1;
    const current = latest;
    const parts = Array.from({ length: Math.ceil(keys.length / keysPerRead) }, (_, index) => keys.slice(index * keysPerRead, (index + 1) * keysPerRead));
    const answers = await Promise.all(parts.map((part) => requests.labels(part)));
    if (current !== latest || answers.some(({ kind }) => kind !== "done")) return;
    labels.value = new Map(answers.flatMap((sent) => (sent.kind === "done" ? sent.answer.labels.map((label) => [label.key, label] as const) : [])));
  }

  return { labels, read };
}

// One text to watch, which changes only when the keys do.
export const keysIn = (texts: readonly string[], prefixes: readonly string[]): string => mentioned(texts, prefixes).join(" ");
