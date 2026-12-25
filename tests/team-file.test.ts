import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { largestTeamFile, readTeamFile } from "../server/core/team/team-file.ts";
import type { FileProblem } from "../server/core/team/file-readers.ts";

const at = (minute: number) => `2026-03-01T10:${String(minute).padStart(2, "0")}:00.000Z`;
const change = (minute: number, kind: string, fields: object = {}) => ({ at: at(minute), author: "user", kind, ...fields });

const bot = (id: string, fields: object = {}) => ({ id, project: "garden", name: id, agent: "claude", folder: `/bots/${id}`, description: "", createdAt: at(0), removedAt: null, model: null, class: null, color: null, ...fields });
const card = (number: number, fields: object = {}) => ({ project: "garden", number, title: `Card ${number}`, details: "", doneWhen: "", column: "todo", priority: null, type: null, bot: null, createdBy: null, ideaOf: null, epic: null, waitsFor: [], check: null, history: [], runs: [], ...fields });
const run = (fields: object = {}) => ({ bot: "maple", state: "done", result: "Planted.", reason: null, startedAt: at(1), endedAt: at(2), ...fields });
const message = (id: string, fields: object = {}) => ({ id, author: "user", room: null, to: [{ bot: "maple", isDelivered: true }], text: "Hello", createdAt: at(1), quotes: null, ...fields });
const note = (text: string, fields: object = {}) => ({ project: "garden", author: "user", text, isDecision: false, createdAt: at(1), removedAt: null, removedBy: null, ...fields });

const madeUpTeam = () => ({
  format: "agents-guild-team",
  version: 1,
  projects: [
    { id: "garden", name: "Garden", cardPrefix: "GARDEN", lastCard: 9, categories: [{ name: "Builders", bots: ["maple"] }] },
    { id: "kitchen", name: "Kitchen", cardPrefix: "KITCHEN", lastCard: 0, categories: [] },
  ],
  bots: [
    bot("maple", { model: { name: "large", effort: "high" }, class: "mage", color: "teal" }),
    bot("biscuit"),
    bot("pebble", { removedAt: at(5), folder: "/bots/maple" }),
    bot("spoon", { project: "kitchen" }),
  ],
  epics: [{ id: "roses", project: "garden", name: "Roses", createdAt: at(0) }],
  cards: [
    card(1, {
      details: "Two lines\n\tand a tab",
      column: "done",
      priority: "high",
      type: "bug",
      bot: "maple",
      createdBy: "pebble",
      ideaOf: "biscuit",
      epic: "roses",
      check: { command: "npm test", folder: "/bots/maple", allowsWorktree: false },
      history: [
        change(1, "created"),
        change(2, "comment", { author: "maple", text: "I start now." }),
        change(3, "approval", { isApproved: true, reason: "It is small." }),
        change(4, "moved", { author: "app", from: "todo", to: "done" }),
        change(4, "assigned", { from: null, to: "maple" }),
        change(5, "edited", { field: "priority", from: null, to: "high" }),
        change(5, "edited", { field: "details", from: "", to: "Two lines" }),
        change(6, "ordered"),
      ],
      runs: [run(), run({ state: "open", result: null, startedAt: at(3), endedAt: null })],
    }),
    card(2, { waitsFor: [1, 3] }),
    card(3),
  ],
  rooms: [{ id: "shed", project: "garden", name: "The shed", createdAt: at(0), removedAt: null, bots: ["maple", "biscuit"] }],
  messages: [
    message("one"),
    message("two", { author: "biscuit", room: "shed", to: null }),
    message("three", { author: "app", room: "shed", to: null, quotes: "two" }),
    message("four", { author: "biscuit", quotes: "one", to: [{ bot: "maple", isDelivered: false }] }),
  ],
  notes: [note("Water in the morning", { isDecision: true }), note("Old note", { author: "maple", removedAt: at(2), removedBy: "user" })],
  leftOut: [{ kind: "attachment", count: 3, why: "The format has no files." }],
});

const long = (length: number) => "a".repeat(length);
const bytesOf = (value: unknown) => new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value));

type Json = Record<string, unknown>;

// "path" is written as in the answer, such as cards[0].title.
function changed(path: string, value: unknown): unknown {
  const team: unknown = madeUpTeam();
  const steps = path.split(/[.[\]]+/).filter(Boolean);
  const last = steps.pop() ?? "";
  const parent = steps.reduce((item, step) => (item as Json)[step] as Json, team as Json);
  parent[last] = value;
  return team;
}

function problemsOf(value: unknown): readonly FileProblem[] {
  const read = readTeamFile(bytesOf(value));
  return read.kind === "refused" ? read.problems : [];
}

const placesOf = (value: unknown) => problemsOf(value).map(({ place }) => place);

const waiting = (waits: readonly (readonly number[])[]) => ({ ...changed("projects[0].lastCard", 100_000) as object, cards: waits.map((waitsFor, index) => card(index + 1, { waitsFor })) });

test("a file with every kind is read", () => {
  const read = readTeamFile(bytesOf(madeUpTeam()));
  assert.ok(read.kind === "read", JSON.stringify(read));
  const { file } = read;
  assert.deepEqual([file.projects, file.bots, file.epics, file.cards, file.rooms, file.messages, file.notes, file.leftOut].map(({ length }) => length), [2, 4, 1, 3, 1, 4, 2, 1]);
  assert.equal(file.cards[0]?.details, "Two lines\n\tand a tab");
  assert.deepEqual(file.cards[0]?.history[1], { at: Date.parse(at(2)), author: { kind: "bot", bot: "maple" }, kind: "comment", text: "I start now." });
  assert.deepEqual(file.cards[0]?.history[5], { at: Date.parse(at(5)), author: { kind: "user" }, kind: "edited", field: "priority", from: null, to: "high" });
  assert.deepEqual(file.messages[2]?.author, { kind: "app" });
  assert.deepEqual(readTeamFile(bytesOf(madeUpTeam())), read);
});

test("a file that isn't whole is refused", () => {
  const whole = bytesOf(madeUpTeam());
  const refused = [{ place: "", problem: "The file isn't a whole JSON in UTF-8. It may have been cut." }];
  [0, 1, Math.floor(whole.length / 2), whole.length - 1].forEach((length) => assert.deepEqual(readTeamFile(whole.subarray(0, length)), { kind: "refused", problems: refused, total: 1 }));
  const notUtf8 = whole.with(new TextDecoder().decode(whole).indexOf("Water"), 0xff);
  assert.deepEqual(readTeamFile(notUtf8), { kind: "refused", problems: refused, total: 1 });
});

test("a file of another format or version is refused by its first lines", () => {
  const formatProblem = 'The file isn\'t a team: its "format" must be "agents-guild-team".';
  [null, 3, "text", [], {}, changed("format", "another")].forEach((value) => assert.equal(problemsOf(JSON.stringify(value))[0]?.problem, formatProblem));
  [0, 2, "1", null].forEach((version) => assert.deepEqual(problemsOf(changed("version", version)), [{ place: "", problem: "This version of the app reads only the version 1 of the format." }]));
});

test("a file over 64 MB is refused before it is read", () => {
  const text = JSON.stringify(madeUpTeam());
  assert.equal(readTeamFile(bytesOf(text.padEnd(largestTeamFile, " "))).kind, "read");
  assert.deepEqual(problemsOf(text.padEnd(largestTeamFile + 1, " ")), [{ place: "", problem: "The file has more than 64 MB." }]);
});

test("a field that isn't known, is missing or is written twice is refused", () => {
  assert.deepEqual(problemsOf(changed("cards[0].colour", "red")), [{ place: "cards[0]", problem: 'has the field "colour", which this version doesn\'t know' }]);
  assert.deepEqual(problemsOf(changed("permissions", [])), [{ place: "", problem: 'has the field "permissions", which this version doesn\'t know' }]);
  const team = madeUpTeam();
  Object.assign(team.bots[1] ?? {}, { "\u001b[2J": 1 });
  assert.deepEqual(problemsOf(team), [{ place: "bots[1]", problem: "has a field that this version doesn't know" }]);
  assert.deepEqual(problemsOf(JSON.stringify(madeUpTeam()).replace('"cardPrefix":"GARDEN",', "")), [{ place: "projects[0].cardPrefix", problem: "is missing" }]);
  assert.deepEqual(problemsOf(JSON.stringify(madeUpTeam()).replace('"title":"Card 1"', '"title":"Lost","title":"Card 1"')), [{ place: "", problem: "An object of the file has the same field twice." }]);
  assert.deepEqual(problemsOf(changed("cards[0].details", '{"title": "a", "title": "b"} \\" : ')), []);
});

test("a text of escapes that fills the file is refused by its limit", () => {
  const [before = "", after = ""] = JSON.stringify(changed("cards[0].details", "HERE")).split("HERE");
  const room = largestTeamFile - before.length - after.length;
  ["\\n", "\\\"", "\\\\"].forEach((escape) => {
    const text = `${before}${escape.repeat(Math.floor(room / 2))}${after}`;
    assert.deepEqual(problemsOf(text), [{ place: "cards[0].details", problem: "has more than 100000 characters" }]);
  });
});

test("only the first 20 problems are listed, with their total", () => {
  const read = readTeamFile(bytesOf({ ...madeUpTeam(), cards: Array.from({ length: 30 }, (_, index) => card(index + 1, { title: "" })) }));
  assert.ok(read.kind === "refused");
  assert.deepEqual([read.problems.length, read.total, read.problems[19]?.place], [20, 30, "cards[19].title"]);
});

test("a problem never repeats a text of the file", () => {
  const secret = "secret\u001b[2J";
  const fields = ["projects[0].name", "bots[0].name", "bots[0].folder", "bots[0].project", "epics[0].name", "cards[0].title", "cards[0].column", "cards[0].details", "cards[0].history[1].text", "cards[0].history[0].kind", "cards[0].history[0].at", "rooms[0].name", "messages[0].text", "notes[0].text", "leftOut[0].why"];
  fields.forEach((field) => {
    const problems = problemsOf(changed(field, secret));
    assert.deepEqual(problems.map(({ place }) => place), [field]);
    assert.ok(!JSON.stringify(problems).includes("secret"), field);
  });
});

test("each value follows the rules of the page", () => {
  const refused: readonly (readonly [string, readonly unknown[]])[] = [
    ["projects[0].name", ["", " Garden", long(101), 5]],
    ["projects[0].lastCard", [-1, 1.5, "9", 10 ** 15]],
    ["projects[0].categories[0].name", ["", long(41), " Builders"]],
    ["bots[0].id", ["user", "app", ""]],
    ["bots[0].name", ["two words", "everyone", long(51), "e\u0301"]],
    ["bots[0].folder", ["bots/maple", "/", "/bots/../maple", "/bots//maple", "/bots/maple/", "/bots/ma\nple", `/${long(4096)}`]],
    ["bots[0].description", [long(301), "a\u0007"]],
    ["bots[0].model.effort", ["", long(21)]],
    ["bots[0].class", [long(41)]],
    ["epics[0].name", [long(61), "Roses  and more"]],
    ["cards[0].title", ["", long(201), "a\nb", "a\u200b"]],
    ["cards[0].details", [long(30_001), "a\u001b", "\ud800", null]],
    ["cards[0].column", ["later"]],
    ["cards[0].priority", ["huge"]],
    ["cards[0].type", ["wish"]],
    ["cards[0].number", [0]],
    ["cards[0].check.command", ["", long(2001), "a\nb"]],
    ["cards[0].history[1].text", ["", " ", long(30_001)]],
    ["cards[0].history[2].isApproved", ["yes"]],
    ["cards[0].history[5].to", ["huge"]],
    ["cards[0].history[5].field", ["bot"]],
    ["cards[0].history[0].kind", ["fixed", undefined]],
    ["cards[0].runs[0].state", ["waiting"]],
    ["rooms[0].name", ["", long(51)]],
    ["messages[0].text", [" ", long(100_001), "a\u001b"]],
    ["notes[0].text", ["", long(301), "a\nb", " a"]],
    ["notes[0].author", ["app"]],
    ["leftOut[0].count", [0]],
    ["bots[0].createdAt", ["2026-02-30T10:00:00Z", "2026-03-01", "2026-03-01T10:00:00+01:00", 5, null]],
  ];
  refused.forEach(([place, values]) => values.forEach((value) => assert.deepEqual(placesOf(changed(place, value)), [place], `${place}: ${JSON.stringify(value)?.slice(0, 40)}`)));
  ["cards", "cards[0].waitsFor"].forEach((place) => assert.deepEqual(placesOf(changed(place, {})), [place]));
  assert.deepEqual(placesOf(changed("cards[0]", "card")), ["cards[0]"]);
});

test("what one part says about another must be true", () => {
  const cases: readonly (readonly [string, unknown, string?])[] = [
    ["projects[1].id", "garden"],
    ["projects[1].name", "Garden"],
    ["projects[1].cardPrefix", "GARDEN"],
    ["projects[0].lastCard", 2, "cards[2].number"],
    ["projects[0].categories[0].bots[1]", "maple"],
    ["projects[0].categories[0].bots[0]", "nobody"],
    ["projects[0].categories[0].bots[0]", "spoon"],
    ["projects[0].categories[0].bots[0]", "pebble"],
    ["projects[0].categories[1]", { name: "BUILDERS", bots: [] }, "projects[0].categories[1].name"],
    ["bots[1].name", "maple"],
    ["bots[1].folder", "/bots/maple"],
    ["bots[1].folder", "/bots/maple/inside"],
    ["bots[1].project", "nowhere"],
    ["bots[2].removedAt", "2026-02-01T10:00:00Z"],
    ["epics[1]", { id: "tulips", project: "garden", name: "ROSES", createdAt: at(0) }, "epics[1].name"],
    ["epics[0].project", "kitchen", "cards[0].epic"],
    ["cards[2].number", 1],
    ["cards[2].project", "nowhere"],
    ["cards[2].bot", "spoon"],
    ["cards[2].createdBy", "nobody"],
    ["cards[2].ideaOf", "nobody"],
    ["cards[2].epic", "nothing"],
    ["cards[2].waitsFor[0]", 8],
    ["cards[1].waitsFor[1]", 1],
    ["cards[0].history[1].author", "nobody"],
    ["cards[0].history[4].to", "spoon"],
    ["cards[0].history[4].from", "nobody"],
    ["cards[0].history[7].at", at(1)],
    ["cards[0].runs[0].bot", "nobody"],
    ["cards[0].runs[0].endedAt", null],
    ["cards[0].runs[0].endedAt", at(0)],
    ["cards[0].runs[1].endedAt", at(4)],
    ["cards[0].runs[1].startedAt", at(0)],
    ["cards[0].runs[2]", run({ state: "open", startedAt: at(4), endedAt: null }), "cards[0].runs[2].state"],
    ["rooms[0].project", "nowhere"],
    ["rooms[0].bots[1]", "maple"],
    ["rooms[0].bots[1]", "pebble"],
    ["rooms[0].removedAt", "2026-02-01T10:00:00Z"],
    ["rooms[1]", { id: "attic", project: "garden", name: "The shed", createdAt: at(0), removedAt: null, bots: [] }, "rooms[1].name"],
    ["messages[1].id", "one"],
    ["messages[0].room", "shed", "messages[0]"],
    ["messages[0].to", null, "messages[0]"],
    ["messages[0].to", []],
    ["messages[0].to[1]", { bot: "maple", isDelivered: true }, "messages[0].to[1].bot"],
    ["messages[0].to[1]", { bot: "spoon", isDelivered: true }, "messages[0].to[1].bot"],
    ["messages[1].author", "spoon"],
    ["messages[1].room", "cellar"],
    ["messages[2].quotes", "one"],
    ["messages[2].quotes", "four"],
    ["messages[3].createdAt", at(0)],
    ["notes[1].project", "nowhere"],
    ["notes[1].author", "nobody"],
    ["notes[1].isDecision", true],
    ["notes[1].removedBy", null],
    ["notes[1].removedBy", "nobody"],
    ["notes[1].removedAt", at(0)],
    ["notes[2]", note("WATER in the morning"), "notes[2].text"],
  ];
  cases.forEach(([path, value, place = path]) => assert.ok(placesOf(changed(path, value)).includes(place), `${path} = ${JSON.stringify(value).slice(0, 60)}: ${JSON.stringify(problemsOf(changed(path, value)))}`));
});

test("a name of a removed bot or room, and one of another project, can be used again", () => {
  assert.deepEqual(problemsOf(changed("bots[2].name", "maple")), []);
  assert.deepEqual(problemsOf(changed("bots[3].name", "maple")), []);
  assert.deepEqual(problemsOf(changed("rooms[1]", { id: "attic", project: "garden", name: "The shed", createdAt: at(0), removedAt: at(1), bots: ["pebble"] })), []);
  assert.deepEqual(problemsOf(changed("notes[2]", note("Old note"))), []);
});

test("cards that wait in a circle are refused, and a long line of them isn't", () => {
  assert.deepEqual(placesOf(waiting([[1]])), ["cards[0].waitsFor"]);
  assert.deepEqual(placesOf(waiting([[2], [3], [1], [], [4]])), ["cards[0].waitsFor", "cards[1].waitsFor", "cards[2].waitsFor"]);
  assert.deepEqual(placesOf(waiting([[2, 3], [1], []])), ["cards[0].waitsFor", "cards[1].waitsFor"]);
  assert.deepEqual(placesOf(waiting([[2, 3], [4], [4], []])), []);
  const many = (count: number) => waiting([Array.from({ length: count }, (_, index) => index + 2), ...Array.from({ length: count }, () => [])]);
  assert.deepEqual(placesOf(many(20)), []);
  assert.deepEqual(problemsOf(many(21)), [{ place: "cards[0].waitsFor", problem: "has more than 20 cards" }]);
  assert.deepEqual(placesOf(waiting(Array.from({ length: 20_000 }, (_, index) => (index === 0 ? [] : [index])))), []);
});

test("a hostile text is only a text", () => {
  const hostile = '"; drop table card; -- $(touch /tmp/x) `id` <script>alert(1)</script> {{7*7}} __proto__';
  const read = readTeamFile(bytesOf(changed("cards[0].details", hostile)));
  assert.ok(read.kind === "read");
  assert.equal(read.file.cards[0]?.details, hostile);
  const text = JSON.stringify(madeUpTeam()).replace('"leftOut"', '"__proto__":{"admin":true},"leftOut"');
  assert.deepEqual(problemsOf(text), [{ place: "", problem: 'has the field "__proto__", which this version doesn\'t know' }]);
});

test("the example of the document is a file that the app reads", () => {
  const document = readFileSync(new URL("../docs/architecture.md", import.meta.url), "utf8");
  const example = /### The file of a team[\s\S]*?```json\n([\s\S]*?)```/.exec(document)?.[1] ?? "";
  assert.deepEqual(problemsOf(example), []);
  assert.equal(readTeamFile(bytesOf(example)).kind, "read");
});
