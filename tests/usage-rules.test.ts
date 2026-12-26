import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import type { DatedAnswer, UsageSource, UsageStore, UsedBot } from "../server/core/ports/usage.ts";
import { createUsageReader, type UsageReader } from "../server/core/team/usage-reading.ts";
import { createUsageView } from "../server/core/team/usage.ts";

const day = 86_400_000;
const noon = new Date(2026, 11, 25, 12).getTime();
const nothing = { input: 0, cacheWritten: 0, cacheRead: 0, output: 0 };

const botOf = (id: number, changes: Partial<UsedBot> = {}): UsedBot => ({ id, project: 1, name: `bot-${id}`, agent: "claude", folder: "shared", removedAtMilliseconds: null, readAtMilliseconds: noon, ...changes });

const storeOf = (bots: readonly UsedBot[], changes: Partial<UsageStore> = {}): UsageStore => ({
  bots: () => bots,
  hasProject: () => true,
  file: () => null,
  filesOf: () => [],
  save: () => {},
  saveReadings: () => {},
  firstDay: () => null,
  sums: () => [],
  sumsBetween: () => [],
  quartersSince: () => null,
  projectOf: () => 1,
  limits: () => null,
  saveLimits: () => {},
  ...changes,
});

const quiet: UsageReader = { start: () => {}, stop: () => {}, ask: () => {}, limitsRead: async () => {}, keepFilesOf: async () => {}, revision: () => "", hasFailed: () => false, problemOfLimits: () => null };

const viewOf = async (bots: readonly UsedBot[], changes: Partial<UsageStore> = {}) => {
  const found = await createUsageView({ store: storeOf(bots, changes), reader: quiet, sources: new Map([["claude", { readLimits: async () => ({ kind: "nothingSaved" }) }]]), now: () => noon }).read(1);
  assert.ok(found);
  return found;
};

test("a removed bot whose numbers of today aren't known is left out of today", async () => {
  const gone = botOf(2, { removedAtMilliseconds: noon - day, readAtMilliseconds: noon - day });
  const { usage } = await viewOf([botOf(1), gone], { firstDay: () => "2026-12-24", sums: () => [{ bot: 2, model: "model-a", tokens: nothing }] });
  assert.ok("today" in usage && usage.today.kind === "known" && usage.lastSevenDays.kind === "known");
  assert.deepEqual([usage.today, usage.lastSevenDays].map((period) => period.bots.map(({ bot }) => bot)), [[1], [1, 2]]);
});

test("a team whose agents don't tell is ready at once", async () => {
  const { usage } = await viewOf([botOf(1, { agent: "droid", readAtMilliseconds: null })]);
  assert.deepEqual([usage.kind, "readAtMilliseconds" in usage && usage.readAtMilliseconds], ["ready", noon]);
});

test("the limits are only of the agents of the bots that are there", async () => {
  const { limits } = await viewOf([botOf(1), botOf(2, { agent: "droid", removedAtMilliseconds: noon })]);
  assert.deepEqual(limits.map(({ agent }) => agent), ["claude"]);
});

// Nothing here waits for a disk, so a few turns end a reading.
const settle = async () => {
  for (let turns = 0; turns < 50; turns += 1) await turn();
};

function reading(bots: readonly UsedBot[], steps: number = 1) {
  const clock = { now: noon };
  const saved: { readonly bot: number; readonly answers: number }[] = [];
  const readings: number[] = [];
  const looks: (() => void)[] = [];
  const answer = (id: number): DatedAnswer & { readonly atMilliseconds: number } => ({ id: String(id), atMilliseconds: noon, model: "model-a", tokens: nothing, day: "", quarterMilliseconds: 0 });
  const source: UsageSource = {
    readLimits: async () => ({ kind: "nothingSaved" }),
    files: {
      list: async () => [{ path: "one", size: 1 }],
      isOf: async () => true,
      isRead: () => false,
      read: async (_path, position) => {
        const at = Number(position ?? 0) + 1;
        return { answers: [answer(at)], position: String(at), bytes: 1, next: at < steps ? "more" : "end" };
      },
    },
  };
  const reader = createUsageReader({
    store: storeOf(bots, { save: (_path, bot, _position, answers) => void saved.push({ bot, answers: answers.length }), saveReadings: () => void readings.push(clock.now) }),
    sources: new Map([["claude", source]]),
    now: () => clock.now,
    onChange: () => {},
    onError: (_bot, error) => assert.fail(String(error)),
    after: (milliseconds, run) => {
      if (milliseconds < 1000) setImmediate(run);
      else looks.push(run);
      return () => {};
    },
  });
  const read = async () => {
    reader.ask();
    await settle();
  };
  return { reader, clock, saved, readings, looks, read };
}

test("a reading begins again when the clock went back", async () => {
  const { clock, readings, read } = reading([botOf(1)]);
  await read();
  clock.now -= 3_600_000;
  await read();
  assert.equal(readings.length, 2);
});

test("a new file is of the bot that is there, or else of the last removed one that wasn't read after its removal", async () => {
  const removed = (id: number, readAtMilliseconds: number | null = null) => botOf(id, { removedAtMilliseconds: noon, readAtMilliseconds });
  const holders = [[botOf(1), removed(2)], [removed(1), removed(2)], [removed(1), removed(2, noon)]].map(async (bots) => {
    const { saved, read } = reading(bots);
    await read();
    return saved.map(({ bot }) => bot);
  });
  assert.deepEqual(await Promise.all(holders), [[1], [2], [1]]);
});

test("the daily look doesn't begin a reading for a removed bot that was read after its removal", async () => {
  const { reader, clock, readings, looks } = reading([botOf(1, { removedAtMilliseconds: noon - 2 * day, readAtMilliseconds: noon - day })]);
  reader.start();
  clock.now += 60_000;
  looks[0]?.();
  await settle();
  assert.deepEqual([readings, looks.length], [[], 2]);
});

test("small parts of a file are saved together", async () => {
  const { saved, read } = reading([botOf(1)], 3);
  await read();
  assert.deepEqual(saved, [{ bot: 1, answers: 3 }]);
});
