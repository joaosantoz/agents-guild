import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { createFiles } from "../server/adapters/files/files.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { BotCopies } from "../server/core/ports/bot-copies.ts";
import type { Files } from "../server/core/ports/files.ts";
import { type BotFilesNotice, followBotFiles, longestCopiedFile, readBotFiles } from "../server/core/team/bot-files.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { temporaryFolder } from "./team-folders.ts";

const dayName = (day: number) => `2026-01-${String(day).padStart(2, "0")}`;
const files = createFiles();
const modeOf = (path: string) => statSync(path).mode & 0o777;

async function teamWith(context: TestContext, names: readonly string[]) {
  const place = temporaryFolder(context);
  const folder = join(place, "team");
  const team = await openTeam({ rules: deliveryRules, folder, now: () => 1 });
  context.after(() => team.close().catch(() => undefined));
  team.store.createProject({ name: "one", cardPrefix: "ONE" });
  for (const name of names) {
    mkdirSync(join(place, name));
    assert.equal(team.store.createBot({ project: 1, name, agent: "claude", folder: join(place, name), description: "", reusesFolder: false }, 1).kind, "created");
  }
  const bots = () => team.store.bots(1);
  const copy = async (day: number) => {
    const made = await team.store.copyDaily(dayName(day));
    await team.botCopies.save(dayName(day), await readBotFiles(files, bots()));
    return made;
  };
  return { ...team, place, folder, copies: join(folder, "copies"), bots, copy, of: (day: number, ...path: readonly string[]) => join(folder, "copies", `bots-${dayName(day)}`, ...path) };
}

const contentsOf = (folder: string) => readdirSync(folder).toSorted().map((name) => [name, readFileSync(join(folder, name), "latin1"), statSync(join(folder, name)).mtimeMs]);

test("a copy has the two files of each bot with the same bytes, only for the user, and changes nothing in their folders", async (context) => {
  const { place, copy, of, bots } = await teamWith(context, ["maple", "pebble"]);
  assert.deepEqual(bots().map(({ isOn }) => isOn), [false, false]);
  const bytes = Buffer.from([0xff, 0x00, 0x0d, 0x0a, 0xc3]);
  writeFileSync(join(place, "maple", "AGENTS.md"), bytes);
  writeFileSync(join(place, "maple", "MEMORY.md"), "remember");
  writeFileSync(join(place, "maple", "other.md"), "not copied");
  writeFileSync(join(place, "pebble", "MEMORY.md"), "");
  const before = ["maple", "pebble"].map((name) => contentsOf(join(place, name)));
  await copy(1);
  assert.deepEqual(["maple", "pebble"].map((name) => contentsOf(join(place, name))), before);
  assert.deepEqual([readdirSync(of(1)).toSorted(), readdirSync(of(1, "1")).toSorted(), readdirSync(of(1, "2"))], [["1", "2", "list.json"], ["AGENTS.md", "MEMORY.md"], ["MEMORY.md"]]);
  assert.deepEqual([readFileSync(of(1, "1", "AGENTS.md")), readFileSync(of(1, "1", "MEMORY.md"), "utf8"), readFileSync(of(1, "2", "MEMORY.md"), "utf8")], [bytes, "remember", ""]);
  assert.deepEqual([of(1), of(1, "1"), of(1, "1", "AGENTS.md"), of(1, "list.json")].map(modeOf), [0o700, 0o700, 0o600, 0o600]);
  assert.deepEqual(JSON.parse(readFileSync(of(1, "list.json"), "utf8")), {
    day: dayName(1),
    bots: [
      { bot: 1, name: "maple", folder: bots()[0]?.folder, files: [{ name: "AGENTS.md", bytes: 5 }, { name: "MEMORY.md", bytes: 8 }] },
      { bot: 2, name: "pebble", folder: bots()[1]?.folder, files: [{ name: "AGENTS.md", leftOut: "notFound" }, { name: "MEMORY.md", bytes: 0 }] },
    ],
  });
});

test("a link to outside, a file too large and a folder that is gone are left out with the reason, and the others are copied", async (context) => {
  const { place, copy, of } = await teamWith(context, ["maple", "pebble", "biscuit"]);
  writeFileSync(join(place, "secret"), "outside");
  symlinkSync(join(place, "secret"), join(place, "maple", "AGENTS.md"));
  writeFileSync(join(place, "maple", "MEMORY.md"), "x".repeat(longestCopiedFile + 1));
  rmSync(join(place, "pebble"), { recursive: true });
  writeFileSync(join(place, "biscuit", "MEMORY.md"), "x".repeat(longestCopiedFile));
  assert.equal((await copy(1)).kind, "made");
  const list = JSON.parse(readFileSync(of(1, "list.json"), "utf8"));
  assert.deepEqual(list.bots.map((bot: { files: readonly object[] }) => bot.files), [
    [{ name: "AGENTS.md", leftOut: "notInFolder" }, { name: "MEMORY.md", leftOut: "tooLarge" }],
    [{ name: "AGENTS.md", leftOut: "folderGone" }, { name: "MEMORY.md", leftOut: "folderGone" }],
    [{ name: "AGENTS.md", leftOut: "notFound" }, { name: "MEMORY.md", bytes: longestCopiedFile }],
  ]);
  assert.deepEqual([readdirSync(of(1, "1")), readdirSync(of(1, "3"))], [[], ["MEMORY.md"]]);
});

const readingOf = async (texts: readonly string[]) => {
  const left = [...texts];
  const changing: Files = { read: async (_folder, path) => (path.endsWith("AGENTS.md") ? { kind: "notFound" } : { kind: "read", path, bytes: Buffer.from(left.shift() ?? assert.fail("one reading too many")) }) };
  const [bot] = await readBotFiles(changing, [{ id: 1, name: "maple", folder: "/maple" }]);
  return bot?.files[1];
};

test("a file that changes while it is read is read once more, and then left out", async () => {
  assert.deepEqual(await readingOf(["half", "whole", "whole"]), { name: "MEMORY.md", bytes: Buffer.from("whole") });
  assert.deepEqual(await readingOf(["one", "two", "six"]), { name: "MEMORY.md", leftOut: "changed" });
});

test("a memory that became empty doesn't replace the days before, and the files leave with the database of their day", async (context) => {
  const { place, copies, copy, of } = await teamWith(context, ["maple"]);
  const memory = join(place, "maple", "MEMORY.md");
  writeFileSync(memory, "remember");
  for (let day = 1; day <= 7; day += 1) await copy(day);
  writeFileSync(memory, "");
  writeFileSync(join(copies, "bots-2025-01-01"), "a file");
  symlinkSync(join(place, "maple"), join(copies, "bots-2025-01-02"));
  mkdirSync(join(copies, "bots-mine"));
  await copy(8);
  assert.deepEqual([readFileSync(of(7, "1", "MEMORY.md"), "utf8"), readFileSync(of(8, "1", "MEMORY.md"), "utf8")], ["remember", ""]);
  const days = [2, 3, 4, 5, 6, 7, 8];
  assert.deepEqual(readdirSync(copies).toSorted(), ["bots-2025-01-01", "bots-2025-01-02", ...days.map((day) => `bots-${dayName(day)}`), "bots-mine", ...days.map((day) => `team-${dayName(day)}.db`)]);
  assert.equal(readFileSync(memory, "utf8"), "");
});

test("a link in the place of the folder of a day is never followed or deleted when its database leaves", async (context) => {
  const { place, copies, store, of } = await teamWith(context, ["maple"]);
  writeFileSync(join(place, "maple", "MEMORY.md"), "remember");
  symlinkSync(join(place, "maple"), of(1));
  for (let day = 1; day <= 8; day += 1) await store.copyDaily(dayName(day));
  assert.deepEqual([existsSync(join(copies, `team-${dayName(1)}.db`)), existsSync(of(1)), readFileSync(join(place, "maple", "MEMORY.md"), "utf8")], [false, true, "remember"]);
});

test("files that can't be deleted keep only the database of their day, and the next day tries again", { skip: process.getuid?.() === 0 && "root deletes any file" }, async (context) => {
  const { copies, copy, of } = await teamWith(context, ["maple"]);
  for (let day = 1; day <= 7; day += 1) await copy(day);
  writeFileSync(of(1, "1", "MEMORY.md"), "remember");
  chmodSync(of(1, "1"), 0o500);
  context.after(() => existsSync(of(1, "1")) && chmodSync(of(1, "1"), 0o700));
  const databases = () => readdirSync(copies).filter((name) => name.startsWith("team-")).length;
  assert.deepEqual(await copy(8), { kind: "made", keptOldCopiesBecause: { kind: "filesNotDeleted", file: `team-${dayName(1)}.db` } });
  assert.equal(databases(), 8);
  chmodSync(of(1, "1"), 0o700);
  assert.deepEqual(await copy(9), { kind: "made", keptOldCopiesBecause: null });
  assert.deepEqual([databases(), existsSync(of(1))], [7, false]);
});

test("a copy that fails leaves nothing behind, and a start deletes only the unfinished folders", async (context) => {
  const { copies, folder, botCopies, close } = await teamWith(context, []);
  const bot = { id: 1, name: "maple", folder: "/maple", files: [{ name: "none/MEMORY.md", bytes: Buffer.from("x") }] };
  await assert.rejects(botCopies.save(dayName(1), [bot]));
  assert.deepEqual(readdirSync(copies), []);
  await close();
  const id = "0b0e7a52-6b0f-4c1e-9a53-0f3c5f9f3f11";
  const others = ["copying-bots-1", `copying-bots-${id}.old`, `bots-${dayName(1)}`];
  [`copying-bots-${id}`, ...others].forEach((name) => mkdirSync(join(copies, name, "1"), { recursive: true }));
  await (await openTeam({ rules: deliveryRules, folder, now: () => 1 })).close();
  assert.deepEqual(readdirSync(copies).toSorted(), others.toSorted());
});

test("the files wait for the database of the day, and are copied once", async (context) => {
  const { store, botCopies, copies, of } = await teamWith(context, []);
  assert.equal(botCopies.stateOf(dayName(1)), "waitsForDatabase");
  await store.copyDaily(dayName(1));
  assert.equal(botCopies.stateOf(dayName(1)), "missing");
  await botCopies.save(dayName(1), []);
  assert.equal(botCopies.stateOf(dayName(1)), "made");
  rmSync(of(1), { recursive: true });
  symlinkSync(copies, of(1));
  assert.throws(() => botCopies.stateOf(dayName(1)), /isn't a folder/);
});

test("the server looks every minute, tries a failure again after 30 minutes, tells each problem once, and stops", async () => {
  let time = new Date(2026, 0, 1, 12).getTime();
  let state: ReturnType<BotCopies["stateOf"]> = "waitsForDatabase";
  let isFull = true;
  let canceled = 0;
  const checks: (() => void)[] = [];
  const saves: string[] = [];
  const told: BotFilesNotice[] = [];
  const copiesOf: BotCopies = {
    stateOf: () => state,
    save: async (day) => {
      saves.push(day);
      if (isFull) throw new Error("no space");
      state = "made";
    },
  };
  const large: Files = { read: async (_folder, path) => ({ kind: path.endsWith("AGENTS.md") ? "tooLarge" : "notFound" }) };
  const after = (milliseconds: number, run: () => void) => {
    assert.equal(milliseconds, 60_000);
    checks.push(run);
    return () => void (canceled += 1);
  };
  const following = followBotFiles({ bots: () => [{ id: 3, name: "maple", folder: "/maple" }], files: large, copies: copiesOf, now: () => time, after, tell: (notice) => void told.push(notice) });
  const minutes = async (count: number) => {
    for (let minute = 0; minute < count; minute += 1) {
      time += 60_000;
      checks.at(-1)?.();
      await setImmediate();
    }
  };
  await setImmediate();
  await minutes(5);
  assert.deepEqual(saves, []);
  state = "missing";
  await minutes(1);
  await minutes(29);
  assert.equal(saves.length, 1);
  await minutes(1);
  assert.equal(saves.length, 2);
  isFull = false;
  await minutes(30);
  await minutes(60);
  assert.equal(saves.length, 3);
  state = "missing";
  await minutes(1);
  assert.equal(saves.length, 4);
  assert.deepEqual(told, [{ kind: "botFilesFailed", reason: "no space" }, { kind: "botFilesLeftOut", files: [{ bot: 3, file: "AGENTS.md", reason: "tooLarge" }] }]);
  state = "missing";
  const before = checks.length;
  following.look();
  following.look();
  await setImmediate();
  assert.deepEqual([saves.length, checks.length, canceled], [5, before + 1, 1]);
  following.stop();
  following.look();
  await setImmediate();
  assert.deepEqual([saves.length, checks.length, canceled], [5, before + 1, 2]);
});

test("the steps of the README bring a memory back, and keep the one of now", async (context) => {
  const { place, folder, copies, copy } = await teamWith(context, ["maple"]);
  const memory = join(place, "maple", "MEMORY.md");
  writeFileSync(memory, "remember");
  await copy(31);
  writeFileSync(memory, "half");
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const [, section = ""] = /\n### Going back to an older memory of a bot\n([\s\S]*?)\n## /.exec(readme) ?? [];
  const [, written = ""] = /```sh\n([\s\S]*?)```/.exec(section) ?? [];
  assert.ok(written.includes('"$HOME/guild-trial/team"') && written.includes('"$HOME/guild-trial/maple"'));
  const steps = written.replace('"$HOME/guild-trial/team"', () => `'${folder}'`).replace('"$HOME/guild-trial/maple"', () => `'${join(place, "maple")}'`);
  const run = () => spawnSync("/bin/sh", ["-c", steps], { encoding: "utf8", env: { PATH: "/usr/bin:/bin" } });
  const { status, stderr } = run();
  assert.deepEqual([status, stderr, readFileSync(memory, "utf8")], [0, "", "remember"]);
  const [kept = "", ...others] = readdirSync(join(place, "maple")).filter((name) => name !== "MEMORY.md");
  assert.match(kept, /^MEMORY\.md\.before-\d{8}-\d{6}$/);
  assert.deepEqual([others, readFileSync(join(place, "maple", kept), "utf8")], [[], "half"]);
  rmSync(join(copies, `bots-${dayName(31)}`), { recursive: true });
  assert.notEqual(run().status, 0);
  assert.equal(readFileSync(memory, "utf8"), "remember");
});
