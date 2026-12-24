import assert from "node:assert/strict";
import test from "node:test";
import { inTurn } from "../server/adapters/lines/turns.ts";
import { createTurnReader } from "../server/core/team/turn-reader.ts";

test("a reading that never ends gives its place to the next one after its limit", async () => {
  const stuck = inTurn("queue", () => new Promise(() => {}), 30);
  const next = inTurn("queue", async () => "read");
  await assert.rejects(stuck, /didn't answer in 0.03 s/);
  assert.equal(await next, "read");
});

test("the reader forgets the deliveries that aren't open any more, and only of that bot", async () => {
  const reader = createTurnReader(() => 1);
  const searched: number[] = [];
  const read = (bot: number, delivery: number) =>
    reader.read({
      bot, delivery, mark: "m", folder: "/",
      conversations: { read: async () => ({ entries: [], position: "1", startsAgain: false, hasMore: false }) },
      find: async () => {
        searched.push(delivery);
        return { conversation: "one", position: "0", arrivedAtMilliseconds: 1 };
      },
    });
  const readAll = async () => {
    await read(1, 1);
    await read(1, 2);
    await read(2, 3);
  };
  await readAll();
  reader.keepOnly(1, [2]);
  await readAll();
  assert.deepEqual(searched, [1, 2, 3, 1]);
});
