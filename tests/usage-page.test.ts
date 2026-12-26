import assert from "node:assert/strict";
import test from "node:test";
import type { AccountLimit, LimitsOfAgent, UsageBot, UsageOfBot, UsagePeriod, UsageTokens, UsageView } from "../contract/usage.ts";
import { dayText, hourText, whenText } from "../web/usage/hours.ts";
import { limitRow } from "../web/usage/limits.ts";
import { listText } from "../web/usage/names.ts";
import { createReading, type Reading } from "../web/usage/reading.ts";
import { askUsage, type Sent } from "../web/usage/requests.ts";
import { failureText, hasNoBots, periodText, tableOf, type ReadUsage, sumNotes } from "../web/usage/table.ts";

const minute = 60_000;
const hour = 60 * minute;
const at = (day: number, hours: number, minutes = 0, year = 2026) => new Date(year, 11, day, hours, minutes).getTime();
const now = at(25, 10, 45);
const plain = (text: string | null) => text?.replaceAll("\u202f", " ") ?? null;
const tokens = (input: number, output: number, cacheRead = 0, cacheWritten = 0): UsageTokens => ({ input, cacheWritten, cacheRead, output });
const limit = (usedPercent: number | null, resetsAtMilliseconds: number | null = at(28, 9), kind: "session" | "week" | "other" = "week"): AccountLimit => ({ limit: { kind }, usedPercent, resetsAtMilliseconds });
const limitsAt = (readAtMilliseconds: number, ...limits: AccountLimit[]): LimitsOfAgent => ({ agent: "claude", kind: "read", readAtMilliseconds, limits });
const lineOf = (readAt: number, one: AccountLimit) => {
  const [line] = limitRow(limitsAt(readAt, one), now).lines ?? [];
  return line && [line.percent, line.tone, line.used, plain(line.resets)];
};
const bot = (id: number, name: string, changes: Partial<UsageBot> = {}): UsageBot => ({ bot: id, name, isRemoved: false, reading: { kind: "read", readAtMilliseconds: at(25, 10, 44) }, agentsThatDoNotTell: [], ...changes });
const known = (id: number, spent: UsageTokens, ...models: string[]): UsageOfBot => ({ kind: "known", bot: id, tokens: spent, models: models.map((model, index) => ({ model, tokens: tokens(index, 0) })) });
const period = (team: UsageTokens, ...bots: UsageOfBot[]): UsagePeriod => ({ kind: "known", firstDay: "2026-12-19", team, bots });
const usageOf = (bots: UsageBot[], today: UsagePeriod, changes: Partial<ReadUsage> = {}): ReadUsage => ({ kind: "ready", readAtMilliseconds: at(25, 10, 44), bots, today, lastSevenDays: today, allTime: today, ...changes });
const reasonOf = (agent: string, kind: "nothingSaved" | "neverRead" | "notTold") => limitRow({ agent, kind }, now).details;
const old = (day: number) => ({ reading: { kind: "old", readAtMilliseconds: at(day, 9, 10) } }) as const;
const failure = (bots: UsageBot[], changes: Partial<ReadUsage> = {}) => {
  const usage = usageOf(bots, period(tokens(1, 0), ...bots.filter(({ isRemoved }) => !isRemoved).map(({ bot: id }) => known(id, tokens(1, 0)))), changes);
  const table = tableOf(usage, "today", now);
  return [plain(failureText(usage, table, now)), table.rows.map(({ readAt }) => plain(readAt))];
};
const view = (nowMilliseconds: number): UsageView => ({ nowMilliseconds, limits: [], usage: { kind: "noProject" } });
const sumNotesOf = (...bots: UsageBot[]) => sumNotes(usageOf(bots, period(tokens(0, 0))));

test("the hours say the day only when it isn't today, and the year only when it isn't this one", () => {
  assert.deepEqual([at(25, 10, 42), at(23, 7, 40), at(23, 7, 40, 2025)].map((moment) => plain(hourText(moment, now))), ["10:42", "Dec 23, 07:40", "Dec 23, 2025, 07:40"]);
  assert.deepEqual([plain(whenText("Read", at(25, 1), now)), plain(whenText("Resets", at(26, 1), now))], ["Read at 01:00", "Resets on Dec 26, 01:00"]);
  assert.equal(dayText("2026-12-19"), "Dec 19, 2026");
});

test("a limit is rounded down, and its color follows the number that is shown", () => {
  const read = at(25, 10, 42);
  assert.deepEqual([79.9, 80, 99.7, 100, 104].map((percent) => lineOf(read, limit(percent))?.slice(0, 3)), [[79, "normal", "79% used"], [80, "high", "80% used"], [99, "high", "99% used"], [100, "reached", "Reached"], [100, "reached", "Reached"]]);
  assert.deepEqual([lineOf(read, limit(null)), lineOf(read, limit(5, null))], [[null, "normal", "Not known", "Resets on Dec 28, 09:00"], [5, "normal", "5% used", null]]);
});

test("an old reading is the least that the use can be, and nothing is known after the reset", () => {
  const read = now - 3 * hour;
  assert.deepEqual([lineOf(read, limit(84)), lineOf(read, limit(100)), lineOf(read, limit(84, null))].map((line) => line?.[2]), ["At least 84% used", "Reached", "84% used"]);
  assert.deepEqual(lineOf(now - minute, limit(100, at(25, 10))), [null, "normal", "Not known", "Reset at 10:00"]);
  assert.deepEqual(lineOf(now - minute, limit(100, now)), [null, "normal", "Not known", "Reset at 10:45"]);
  const row = (readAt: number) => limitRow(limitsAt(readAt), now);
  assert.deepEqual([now - hour, read, at(23, 7, 40)].map((readAt) => [plain(row(readAt).details), row(readAt).isOld]), [["Read at 09:45", false], ["Read at 07:45, 3 h ago", true], ["Read on Dec 23, 07:40, 2 d ago", true]]);
});

test("the limits have an order, and the ones without a name come last, the most used first", () => {
  const model: AccountLimit = { ...limit(1), limit: { kind: "weekOfModel", model: "Fable" } };
  const row = limitRow(limitsAt(now, limit(10, null, "other"), limit(null, null, "other"), limit(20, null, "other"), model, limit(1), limit(1, null, "session")), now);
  assert.deepEqual(row.lines?.map(({ name, percent }) => [name, percent]), [["Session", 1], ["Week", 1], ["Week, Fable", 1], ["Another limit", 20], ["Another limit", 10], ["Another limit", null]]);
});

test("each reason for no limits has its text", () => {
  assert.deepEqual([reasonOf("claude", "nothingSaved"), reasonOf("claude", "neverRead"), reasonOf("droid", "notTold")], ["Claude Code has no limits saved for this account.", "The app couldn't read the limits of Claude Code.", "Droid doesn't tell its limits."]);
});

test("the table adds what was written to the cache to the input, and shows complete numbers", () => {
  const usage = usageOf([bot(1, "Juniper"), bot(2, "Otis", { isRemoved: true })], period(tokens(1000, 500, 2_000_000, 500), known(1, tokens(1000, 0, 2_000_000, 500), "small", "large"), known(2, tokens(0, 500))));
  const { team, teamNote, rows } = tableOf(usage, "today", now);
  assert.deepEqual(team?.map(({ label, text }) => [label, text]), [["Input", "1,500"], ["Output", "500"], ["Cached", "2,000,000"], ["Total", "2,002,000"]]);
  assert.deepEqual([teamNote, rows.map(({ name, part }) => [name, part])], [null, [["Juniper", 75], ["Otis (removed)", 25]]]);
  assert.deepEqual(rows.map(({ models }) => models.map(({ model }) => model)), [["large", "small"], []]);
});

test("what isn't known is never zero, and says why", () => {
  const without = ["devin"];
  const bots = [
    bot(1, "ant", { agentsThatDoNotTell: without }),
    bot(2, "bee", { reading: { kind: "notTold" }, agentsThatDoNotTell: without }),
    bot(3, "cat", { reading: { kind: "neverRead" } }),
    bot(4, "dog", { reading: { kind: "notReadYet" } }),
    bot(5, "eel"),
  ];
  const notKnown = [2, 3, 4].map((id): UsageOfBot => ({ kind: "notKnown", bot: id }));
  const { rows, teamNote } = tableOf(usageOf(bots, period(tokens(0, 0), known(1, tokens(0, 0), "opus"), known(5, tokens(0, 0)), ...notKnown)), "today", now);
  assert.deepEqual(rows.map(({ cells, part }) => [cells?.[0]?.text ?? null, part]), [["0", 0], ["0", 0], [null, null], [null, null], [null, null]]);
  assert.deepEqual(rows.map(({ notes }) => notes), [["Without its answers in Devin, which doesn't tell its tokens."], [], ["Devin doesn't tell its tokens."], ["The app couldn't read its numbers."], ["The app hasn't read its numbers yet."]]);
  assert.deepEqual([teamNote, rows[0]?.models.map(({ model, cells }) => [model, cells === null])], ["Without 3 bots whose tokens are not known.", [["opus", false], ["Devin", true]]]);
});

test("a day that wasn't read is not known, and all time without answers is zero", () => {
  const bots = [bot(1, "ant"), bot(2, "bee", { reading: { kind: "notTold" }, agentsThatDoNotTell: ["devin"] }), bot(3, "cat", { isRemoved: true })];
  const usage = usageOf(bots, { kind: "notKnown", firstDay: "2026-12-25" }, { allTime: { kind: "noAnswers" } });
  const today = tableOf(usage, "today", now);
  const allTime = tableOf(usage, "allTime", now);
  assert.deepEqual([today.team, today.teamNote, today.rows.map(({ bot: id, cells }) => [id, cells])], [null, null, [[1, null], [2, null]]]);
  assert.deepEqual([allTime.team?.[3]?.text, allTime.teamNote, allTime.rows.map(({ cells }) => cells?.[3]?.text)], ["0", "Without 1 bot whose tokens are not known.", ["0", undefined]]);
  assert.equal(plain(periodText(usage, "allTime", now)), "No answers found yet. Read at 10:44.");
});

test("the line of the period says when it begins, and loses its hour when nothing could be read", () => {
  const usage = usageOf([], period(tokens(0, 0)));
  assert.deepEqual((["today", "lastSevenDays", "allTime"] as const).map((chosen) => plain(periodText(usage, chosen, now))), [
    "Since midnight. Read at 10:44.",
    "Since Dec 19, 2026, today included. Read at 10:44.",
    "Since Dec 19, 2026, the day of the first answer that the app found. Read at 10:44.",
  ]);
  assert.equal(periodText({ ...usage, kind: "old" }, "today", now), "Since midnight.");
});

test("two names have an and between them, and more have commas before it", () => {
  assert.deepEqual([["ant"], ["ant", "bee"], ["ant", "bee", "cat"]].map(listText), ["ant", "ant and bee", "ant, bee and cat"]);
});

test("a failure names the bots that are in the table", () => {
  assert.deepEqual(failure([bot(1, "ant"), bot(2, "bee", { ...old(25), isRemoved: true })]), [null, [null]]);
  assert.deepEqual(failure([bot(1, "ant", old(25)), bot(2, "bee")]), ["The app couldn't read the numbers of ant. The ones shown for it are from 09:10.", ["Read at 09:10", null]]);
  assert.deepEqual(failure([bot(1, "ant", old(23)), bot(2, "bee", old(25)), bot(3, "cat", old(25))]), ["The app couldn't read the numbers of ant, bee and cat. The ones shown for them are older.", ["Read on Dec 23, 09:10", "Read at 09:10", "Read at 09:10"]]);
  assert.deepEqual(failure([bot(1, "ant", old(25))], { kind: "old", readAtMilliseconds: at(25, 9, 10) }), ["The app couldn't read the numbers. The ones below are from 09:10.", [null]]);
});

test("the page says what the sums leave out, only for the agents of the bots that are there", () => {
  const without = { agentsThatDoNotTell: ["devin"] };
  const untold = { agentWithUntoldRequests: "antigravity" };
  const claude = "Claude Code can count more tokens than this page shows.";
  const antigravity = "antigravity makes some small requests without telling their tokens, so its numbers leave them out.";
  assert.deepEqual([sumNotesOf(bot(1, "ant", without), bot(2, "bee")), sumNotesOf(bot(1, "ant", without), bot(2, "bee", { isRemoved: true })), sumNotesOf()], [[claude], [], []]);
  assert.deepEqual([sumNotesOf(bot(1, "ant", untold), bot(2, "bee", untold)), sumNotesOf(bot(1, "ant", untold), bot(2, "bee"))], [[antigravity], [claude, antigravity]]);
});

test("a project has no bots only when no period has a removed one", () => {
  const empty = period(tokens(0, 0));
  const removed = bot(1, "ant", { isRemoved: true });
  assert.deepEqual([hasNoBots(usageOf([], empty)), hasNoBots(usageOf([removed], empty)), hasNoBots(usageOf([removed], empty, { allTime: period(tokens(1, 0), known(1, tokens(1, 0))) })), hasNoBots(usageOf([bot(2, "bee")], empty))], [true, true, false, false]);
});

function reader() {
  const waiting: ((sent: Sent) => void)[] = [];
  const shown: Reading[] = [];
  let elapsed = 1000;
  const reading = createReading(() => new Promise((resolve) => void waiting.push(resolve)), () => elapsed, (next) => void shown.push(next));
  const answer = async (sent: Sent) => {
    waiting.at(-1)?.(sent);
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { reading, waiting, shown, answer, wait: (milliseconds: number) => void (elapsed += milliseconds) };
}

test("the hour goes on from the one of the server, and a failure keeps the last numbers", async () => {
  const { reading, shown, answer, wait } = reader();
  void reading.refresh();
  await answer({ kind: "done", answer: view(5000) });
  wait(300);
  reading.tick();
  void reading.refresh();
  await answer({ kind: "refused", message: "no" });
  assert.deepEqual(shown.map(({ view: last, now: present, problem }) => [last?.nowMilliseconds, present, problem]), [[5000, 5000, null], [5000, 5300, null], [5000, 5300, "no"]]);
  void reading.refresh();
  await answer({ kind: "done", answer: view(9000) });
  assert.deepEqual([shown.at(-1)?.now, shown.at(-1)?.problem], [9000, null]);
});

test("many changes during a reading ask only once more", async () => {
  const { reading, waiting, answer } = reader();
  void reading.refresh();
  void reading.refresh();
  void reading.refresh();
  assert.equal(waiting.length, 1);
  await answer({ kind: "done", answer: view(1) });
  assert.equal(waiting.length, 2);
  await answer({ kind: "done", answer: view(2) });
  assert.equal(waiting.length, 2);
  void reading.refresh();
  assert.equal(waiting.length, 3);
});

test("the usage is asked with its project, and without one only for the limits", async () => {
  const paths: string[] = [];
  const answering = (body: object, status = 200) => async (path: string) => {
    paths.push(path);
    return new Response(JSON.stringify(body), { status });
  };
  assert.deepEqual(await askUsage(answering({ limits: [] }), 3), { kind: "done", answer: { limits: [] } });
  assert.deepEqual(await askUsage(answering({ error: { code: "x", message: "words" } }, 503), null), { kind: "refused", message: "words" });
  assert.deepEqual([paths, (await askUsage(() => Promise.reject(new Error("down")), 1)).kind], [["/api/usage?project=3", "/api/usage"], "refused"]);
});
