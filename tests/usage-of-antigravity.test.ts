import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import test, { type TestContext } from "node:test";
import { createAntigravityPlaces } from "../server/adapters/antigravity/places.ts";
import { createAntigravityUsage } from "../server/adapters/antigravity/usage.ts";
import type { UsageTokens } from "../server/core/ports/usage.ts";
import { usageText } from "../server/command/usage-words.ts";
import { hour, noon, ofBot, place, textOf, tokensOf } from "./usage-team.ts";

type Numbers = readonly [input: number, cacheRead: number, output: number];
const told = (...[input, cacheRead, output]: Numbers): UsageTokens => ({ input, cacheWritten: 0, cacheRead, output, writtenNotTold: true });
const id = (letter: string) => `${letter.repeat(8)}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`;
const model = "gemini-4-hydrogen-low";

// The lines have the form that Antigravity 1.6.4 wrote with a made-up service.
const answer = (name: string, [input, cacheRead, output]: Numbers = [400, 600, 80], changes: object = {}) => ({
  step_index: 1, type: "PLANNER_RESPONSE", status: "DONE", created_at: new Date(noon - hour).toISOString(), response_id: name, model, input_tokens: input, cache_read_tokens: cacheRead, output_tokens: output, ...changes,
});

async function world(context: TestContext) {
  const { add, start, home, root, ...rest } = await place(context);
  const data = `${home}/.gemini/antigravity-cli`;
  const pathOf = (letter: string) => `${data}/brain/${id(letter)}/.system_generated/logs/transcript_full.jsonl`;
  mkdirSync(data, { recursive: true });
  const write = (letter: string, ...lines: readonly unknown[]) => {
    mkdirSync(dirname(pathOf(letter)), { recursive: true });
    writeFileSync(pathOf(letter), textOf(...lines));
  };
  const tell = (folder: string, letter: string) => appendFileSync(`${data}/history.jsonl`, textOf({ workspace: realpathSync(`${root}/${folder}`), conversationId: id(letter) }));
  const startsSubagent = (letter: string, other: string) => {
    const folder = `${dirname(dirname(pathOf(letter)))}/subagents`;
    mkdirSync(folder, { recursive: true });
    writeFileSync(`${folder}/${id(other)}.json`, "{}");
  };
  const begin = () => start({ antigravity: { files: createAntigravityUsage(home), hasUntoldRequests: true } });
  return { ...rest, root, home, data, pathOf, write, tell, startsSubagent, startWith: start, start: begin, add: (name: string, folder = name) => add(name, { agent: "antigravity", folder }) };
}

test("the tokens are the ones of the lines, and what was written to the cache is not told", async (context) => {
  const { add, write, tell, start } = await world(context);
  const maple = add("maple");
  tell("maple", "a");
  write("a", { type: "USER_INPUT", status: "DONE" }, answer("1"), answer("1"), answer("2", [1, 2, 3], { status: "RUNNING" }), answer("2", [10, 20, 30]));
  const { readAll, ready, view } = start();
  await readAll();
  const { today, bots } = await ready();
  assert.deepEqual(ofBot(today, maple), { kind: "known", bot: maple, tokens: told(410, 620, 110), models: [{ model, tokens: told(410, 620, 110) }] });
  assert.deepEqual([bots[0]?.reading.kind, bots[0]?.agentWithUntoldRequests, (await view()).limits], ["read", "antigravity", [{ agent: "antigravity", kind: "notTold" }]]);
});

test("a stopped answer counts what it told, and one without any tokens adds nothing", async (context) => {
  const { add, write, tell, start } = await world(context);
  const maple = add("maple");
  tell("maple", "a");
  const untold = { response_id: undefined, input_tokens: undefined, cache_read_tokens: undefined, output_tokens: undefined };
  const stopped = { status: "ERROR", error: "context canceled by user" };
  write("a", answer("1", [3000, 0, 90], stopped), answer("2", undefined, { ...stopped, ...untold }), answer("3", undefined, untold), answer("4", [1, 1, 1]));
  const { readAll, ready } = start();
  await readAll();
  assert.deepEqual(tokensOf((await ready()).today, maple), told(3001, 1, 91));
});

test("a compaction counts with its model not known", async (context) => {
  const { add, write, tell, start } = await world(context);
  const maple = add("maple");
  tell("maple", "a");
  write("a", answer("1", [100, 0, 10]), answer("2", [5, 0, 1], { type: "CHECKPOINT", model: undefined }));
  const { readAll, ready } = start();
  await readAll();
  const found = ofBot((await ready()).today, maple);
  assert.deepEqual(found?.kind === "known" && found.models, [{ model, tokens: told(100, 0, 10) }, { model: "not known", tokens: told(5, 0, 1) }]);
});

test("the subagents of a conversation count in its bot, also the ones that a subagent started", async (context) => {
  const { add, write, tell, startsSubagent, start } = await world(context);
  const [maple, cedar] = [add("maple"), add("cedar")];
  tell("maple", "a");
  tell("cedar", "d");
  write("a", answer("1", [1, 1, 1]));
  write("b", answer("2", [10, 10, 10]));
  write("c", answer("3", [100, 100, 100]));
  write("d", answer("4", [7, 7, 7]));
  write("e", answer("5", [9000, 9000, 9000]));
  startsSubagent("a", "b");
  startsSubagent("b", "c");
  startsSubagent("c", "a");
  const { readAll, ready } = start();
  await readAll();
  const { today } = await ready();
  assert.deepEqual([tokensOf(today, maple), tokensOf(today, cedar)], [told(111, 111, 111), told(7, 7, 7)]);
});

test("a conversation goes on in its bot after the history lost it, and a removed file keeps its numbers", async (context) => {
  const { add, write, tell, pathOf, data, start } = await world(context);
  const maple = add("maple");
  tell("maple", "a");
  write("a", answer("1", [1, 1, 1]));
  const { readAll, ready } = start();
  await readAll();
  renameSync(`${data}/history.jsonl`, `${data}/older.jsonl`);
  appendFileSync(pathOf("a"), textOf(answer("2", [10, 10, 10])));
  await readAll();
  assert.deepEqual(tokensOf((await ready()).today, maple), told(11, 11, 11));
  rmSync(pathOf("a"));
  await readAll();
  const { today, bots } = await ready();
  assert.deepEqual([tokensOf(today, maple), bots[0]?.reading.kind], [told(11, 11, 11), "read"]);
});

test("a new format keeps the numbers before it, and is never zero", async (context) => {
  const changes = [{ input_tokens: "400" }, { cache_read_tokens: undefined }, { output_tokens: -1 }, { response_id: undefined }, { model: undefined }, { created_at: "yesterday" }, { input_tokens: undefined, cache_read_tokens: undefined, output_tokens: undefined }];
  const { add, write, tell, start, errors } = await world(context);
  const bots = changes.map((change, index) => {
    const letter = String(index + 1);
    const bot = add(`maple${letter}`);
    tell(`maple${letter}`, letter);
    write(letter, answer(`${letter}-1`, [1, 1, 1]), answer(`${letter}-2`, undefined, change), answer(`${letter}-3`, [10, 10, 10]));
    return { bot, change };
  });
  const cedar = add("cedar");
  tell("cedar", "b");
  write("b", answer("4", [5, 5, 5]));
  const { readAll, ready } = start();
  await readAll();
  const { today, bots: read } = await ready();
  bots.forEach(({ bot, change }) => assert.deepEqual([ofBot(today, bot)?.kind, read.find((one) => one.bot === bot)?.reading.kind], ["notKnown", "neverRead"], JSON.stringify(change)));
  assert.deepEqual([tokensOf(today, cedar), errors.length], [told(5, 5, 5), changes.length]);
});

test("a program doesn't read zero for what no answer told, and a sum with another agent keeps what that one told", async (context) => {
  const { add, write, tell, start, team, root } = await world(context);
  add("maple");
  mkdirSync(`${root}/cedar`);
  const cedar = team.store.createBot({ project: 1, name: "cedar", agent: "claude", folder: `${root}/cedar`, description: "", reusesFolder: true }, noon);
  assert.ok(cedar.kind === "created");
  tell("maple", "a");
  write("a", answer("1", [1, 1, 1]));
  team.usage.save("/cedar", cedar.id, null, [{ id: "c", model: "model-a", tokens: { input: 2, cacheWritten: 3, cacheRead: 4, output: 5 }, day: "2026-12-25", quarterMilliseconds: noon - hour }]);
  const { readAll, view } = start();
  await readAll();
  const answered = { kind: "usage", timeZone: "UTC", ...(await view()) } as const;
  const { allTime } = JSON.parse(usageText(answered, ["--json"]));
  const written = (name: string) => allTime.bots.find((bot: { name: string }) => bot.name === name)?.tokens?.cacheWritten;
  assert.deepEqual([written("maple"), allTime.team.cacheWritten, allTime.team.writtenNotTold], [null, 3, true]);
  assert.match(usageText(answered, []), /antigravity makes some small requests without telling their tokens/);
});

const untold = ({ bots }: { readonly bots: readonly { readonly agentWithUntoldRequests?: string }[] }) => bots.map((bot) => bot.agentWithUntoldRequests);

test("every form of the command says that some requests are not told, and the JSON has a field for it", async (context) => {
  const { add, write, tell, start } = await world(context);
  add("maple");
  tell("maple", "a");
  write("a", answer("1", [1, 1, 1]));
  const { readAll, view, usage } = start();
  await readAll();
  const found = await usage.readPeriod(1, { fromMilliseconds: noon - 2 * hour, toMilliseconds: noon, days: null });
  assert.ok(found.kind === "known");
  const ofPeriod = { kind: "usageOfPeriod", timeZone: "UTC", from: "a", to: "b", firstDay: found.firstDay, team: found.team, bots: found.bots } as const;
  const ofAll = { kind: "usage", timeZone: "UTC", ...(await view()) } as const;
  for (const shown of [ofAll, ofPeriod]) assert.match(usageText(shown, []), /antigravity makes some small requests without telling their tokens/, shown.kind);
  const { today, lastSevenDays, allTime } = JSON.parse(usageText(ofAll, ["--json"]));
  assert.deepEqual([today, lastSevenDays, allTime, JSON.parse(usageText(ofPeriod, ["--json"]))].map(untold), [["antigravity"], ["antigravity"], ["antigravity"], ["antigravity"]]);
});

test("a reading lists a folder once, also with many new conversations", async (context) => {
  const { add, write, tell, startWith, home } = await world(context);
  const maple = add("maple");
  const letters = ["a", "b", "c", "d", "e", "f"];
  for (const letter of letters) {
    tell("maple", letter);
    write(letter, answer(letter, [1, 1, 1]));
  }
  let listings = 0;
  const places = createAntigravityPlaces(home);
  const files = createAntigravityUsage(home, { ...places, filesOf: (folder) => ((listings += 1), places.filesOf(folder)) });
  const { readAll, ready } = startWith({ antigravity: { files, hasUntoldRequests: true } });
  await readAll();
  assert.deepEqual([listings, tokensOf((await ready()).today, maple)], [1, told(6, 6, 6)]);
});
