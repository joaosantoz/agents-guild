import assert from "node:assert/strict";
import test from "node:test";
import type { CardLabel, CardLabelsAnswer } from "../contract/board.ts";
import { createCardLabels, keysIn } from "../web/board/labels.ts";
import type { Sent } from "../web/board/requests.ts";

const label = (key: string, title = "a title"): CardLabel => ({ key, project: 1, number: Number(key.split("-")[1]), title, place: "todo" });
const done = (keys: readonly string[], title?: string): Sent<CardLabelsAnswer> => ({ kind: "done", answer: { labels: keys.map((key) => label(key, title)) } });
const box = <Value>(value: Value) => ({ value });

test("the keys of many texts are read in parts that the server accepts, and each one has its label", async () => {
  const asked: number[] = [];
  const { labels, read } = createCardLabels({ labels: async (keys) => (asked.push(keys.length), done(keys)) }, box);
  await read(Array.from({ length: 250 }, (_, index) => `ONE-${index + 1}`));
  assert.deepEqual([asked, labels.value.size], [[100, 100, 50], 250]);
});

test("an older read of the labels is ignored, and a read that fails keeps the ones on screen", async () => {
  const answers: ((sent: Sent<CardLabelsAnswer>) => void)[] = [];
  const { labels, read } = createCardLabels({ labels: () => new Promise<Sent<CardLabelsAnswer>>((resolve) => void answers.push(resolve)) }, box);
  const [older, newer] = [read(["ONE-1"]), read(["ONE-1"])];
  answers[1]?.(done(["ONE-1"], "moved"));
  answers[0]?.(done(["ONE-1"], "before"));
  await Promise.all([older, newer]);
  const failed = read(["ONE-1"]);
  answers[2]?.({ kind: "noAnswer" });
  await failed;
  assert.equal(labels.value.get("ONE-1")?.title, "moved");
});

test("the keys to read don't change when a text without a new key arrives", () => {
  assert.deepEqual([keysIn(["ONE-1 and ONE-2"], ["ONE"]), keysIn(["ONE-1 and ONE-2", "again ONE-1, `ONE-3`"], ["ONE"]), keysIn(["ONE-1"], [])], ["ONE-1 ONE-2", "ONE-1 ONE-2", ""]);
});
