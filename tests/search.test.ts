import assert from "node:assert/strict";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import type { SearchAnswer } from "../contract/search.ts";
import type { ErrorAnswer } from "../contract/requests.ts";
import { openTeam, type OpenTeam } from "../server/adapters/sqlite/team.ts";
import type { SearchStore } from "../server/core/ports/search.ts";
import { createCardWaits } from "../server/core/team/card-waits.ts";
import { createBoardPage } from "../server/core/team/board-page.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { createSearch, longestSearch, mostResults, pieceOf, retryAfterMilliseconds, type Searched, wordsOf } from "../server/core/team/search.ts";
import { writeInRoom } from "./room-messages.ts";
import { run } from "./running.ts";
import { fakeSession } from "./sessions.ts";
import { temporaryFolder, withDatabase, writeIn } from "./team-folders.ts";

const enough = 60_000;
const names = ["maple", "pebble"];
const noCard = { project: 1, details: "", doneWhen: "", priority: null, cardKind: null, bot: null, ideaOf: null };

function fill(team: OpenTeam, place: string): void {
  team.store.createProject({ name: "one", cardPrefix: "ONE" });
  team.store.createProject({ name: "two", cardPrefix: "TWO" });
  names.forEach((name) => {
    mkdirSync(join(place, name));
    team.store.createBot({ project: 1, name, agent: "claude", folder: join(place, name), description: "", reusesFolder: false }, 1);
  });
  team.rooms.createRoom({ project: 1, name: "garden plans", members: [1, 2] }, 1);
  team.rooms.createRoom({ project: 2, name: "garden two", members: [] }, 1);
}

async function world(context: TestContext) {
  const place = temporaryFolder(context);
  const folder = join(place, "team");
  const file = (name: string) => join(folder, name);
  const clock = { now: 1000 };
  const told: string[] = [];
  const timers = new Set<() => void>();
  const after = (_milliseconds: number, look: () => void) => {
    timers.add(look);
    return () => void timers.delete(look);
  };
  let team = await openTeam({ rules: deliveryRules, folder, now: () => clock.now });
  let search = createSearch({ store: team.search, now: () => clock.now, after, tell: ({ problem }) => void told.push(problem) });
  fill(team, place);
  context.after(() => team.close());
  return {
    place, folder, file, clock, told,
    team: () => team,
    search: () => search,
    board: () => createBoardPage({ team: "/t/bin/guild", store: team.board, pageStore: team.boardPage, works: team.works, waits: createCardWaits({ board: team.board, store: team.waits, onChange: () => undefined, now: () => 1 }), viewOf: () => ({ kind: "notKnown" }), onMessage: () => undefined, identityOf: () => null, command: { path: "", limitMilliseconds: 1 }, projects: team.store.projects, botsOf: team.store.bots, now: () => clock.now }),
    direct: (text: string, ...to: readonly number[]) => team.queue.saveUserMessage({ project: 1, to, text }, (clock.now += 1)),
    inRoom: (text: string) => writeInRoom(team.rooms, 1, text, (clock.now += 1)),
    sql: (text: string) => writeIn(file("team.db"), text),
    ring: () => {
      const due = [...timers];
      timers.clear();
      due.forEach((look) => look());
      return due.length;
    },
    waiting: () => timers.size,
    reopen: async (between: () => void = () => undefined) => {
      search.stop();
      await team.close();
      between();
      team = await openTeam({ rules: deliveryRules, folder, now: () => clock.now });
      search = createSearch({ store: team.search, now: () => clock.now, after, tell: ({ problem }) => void told.push(problem) });
    },
  };
}

const found = (searched: Searched) => (searched.kind === "found" ? searched : assert.fail(JSON.stringify(searched)));
const texts = (searched: Searched) => found(searched).results.map(({ kind, piece }) => [kind, piece.text]);

test("a saved message has its text and the delivery that leads to it in the conversation", async (context) => {
  const { search, direct, sql } = await world(context);
  direct("river to both", 1, 2);
  const message = (id: number, bot = 1) => search().message(1, bot, id);
  assert.deepEqual([message(1)?.target, message(1, 2)?.target], [{ delivery: 1, what: "message" }, { delivery: 2, what: "message" }]);
  sql("update delivery set state = 'cancelled', ended_ms = 1 where id = 1; insert into delivery (message, project, bot) values (1, 1, 1); insert into message (project, author, author_bot, text, created_ms) values (1, 'bot', 1, 'river answer', 5); update delivery set answer = 2 where id = 3");
  assert.deepEqual([message(1)?.target, message(2)], [{ delivery: 3, what: "message" }, { text: "river answer", target: { delivery: 3, what: "answer" }, cutFrom: null }]);
  assert.equal(message(2, 2), null);
  sql("insert into message (project, author, author_bot, text, created_ms) values (1, 'bot', 1, printf('%.*c', 70000, 'x'), 6)");
  assert.deepEqual([message(3)?.target, message(3)?.cutFrom, message(3)?.text.length], [null, 70_000, 64 * 1024]);
});

test("a saved message of another project, of a room or in the conversation of another or a removed bot isn't given", async (context) => {
  const { search, team, direct, inRoom, sql } = await world(context);
  direct("river to maple", 1);
  inRoom("river in the room");
  sql("insert into message (project, author, author_bot, text, created_ms) values (1, 'app', null, 'river notice', 5), (1, 'bot', 1, 'river from maple', 6); insert into delivery (message, project, bot) values (3, 1, 1), (4, 1, 2); insert into message (project, author, author_bot, text, created_ms, room) values (1, 'bot', 1, 'river of maple in the room', 7, 1)");
  const isGiven = (project: number, bot: number, id: number) => search().message(project, bot, id) !== null;
  assert.deepEqual([isGiven(1, 1, 1), isGiven(1, 2, 4)], [true, true]);
  assert.deepEqual([isGiven(2, 1, 1), isGiven(1, 2, 1), isGiven(1, 2, 3), isGiven(1, 1, 2), isGiven(1, 1, 5), isGiven(1, 1, 99)], [false, false, false, false, false, false]);
  team().rooms.removeRoom(1, 3000);
  team().store.removeBot(1, 3000);
  assert.deepEqual([isGiven(1, 1, 1), isGiven(1, 1, 4), isGiven(1, 1, 2)], [false, false, false]);
});

test("a message of the app or of a bot removed later is given in the conversation that has it, and the search still doesn't list it", async (context) => {
  const { search, team, sql } = await world(context);
  sql("insert into message (project, author, author_bot, text, created_ms) values (1, 'app', null, 'river notice', 5), (1, 'bot', 1, 'river from maple', 6); insert into delivery (message, project, bot) values (1, 1, 2), (2, 1, 2)");
  team().store.removeBot(1, 3000);
  assert.deepEqual([1, 2].map((id) => search().message(1, 2, id)), [
    { text: "river notice", target: { delivery: 1, what: "message" }, cutFrom: null },
    { text: "river from maple", target: { delivery: 2, what: "message" }, cutFrom: null },
  ]);
  assert.deepEqual([search().message(1, 3, 1), search().message(2, 2, 1), search().message(2, 2, 2)], [null, null, null]);
  assert.deepEqual(texts(search().find(1, "river")), []);
});

test("a result has its kind, place, author, date and the text around the word", async (context) => {
  const { search, board, direct, inRoom, sql } = await world(context);
  direct("the river is high", 1);
  inRoom("a river in the garden");
  sql("insert into message (project, author, author_bot, text, created_ms, room) values (1, 'bot', 2, 'river answer', 2000, 1), (1, 'app', null, 'river notice', 2001, 1)");
  board().create({ ...noCard, title: "cross it", details: "with a river map" });
  board().comment({ project: 1, number: 1 }, "no river here");
  const room = { kind: "room", room: 1, name: "garden plans" };
  const card = { kind: "card", number: 1, key: "ONE-1", title: "cross it" };
  const user = { kind: "user" };
  const { results, hasMore, isComplete } = found(search().find(1, "river"));
  assert.deepEqual(results.map(({ kind, place, author, atMilliseconds, piece }) => [kind, place, author, atMilliseconds, piece.text]), [
    ["message", room, { kind: "bot", bot: 2, name: "pebble", isRemoved: false }, 2000, "river answer"],
    ["card", card, user, 1002, "with a river map"],
    ["comment", card, user, 1002, "no river here"],
    ["message", room, user, 1002, "a river in the garden"],
    ["message", { kind: "conversation", bot: 1, name: "maple" }, user, 1001, "the river is high"],
  ]);
  assert.deepEqual([hasMore, isComplete, results[1]?.piece.matches], [false, true, [[7, 12]]]);
});

test("the answer of a bot is in the conversation of that bot", async (context) => {
  const { search, sql } = await world(context);
  sql("insert into message (project, author, author_bot, text, created_ms) values (1, 'bot', 2, 'river answer', 5)");
  assert.deepEqual(found(search().find(1, "river")).results.map(({ place }) => place), [{ kind: "conversation", bot: 2, name: "pebble" }]);
});

test("accents, capitals and the end of the last word don't matter, and every word has to be there", async (context) => {
  const { search, inRoom } = await world(context);
  inRoom("Atenção: o rio está cheio");
  for (const text of ["atencao", "ATENÇÃO", "aten", "rio aten", "atencao rio che"]) assert.equal(found(search().find(1, text)).results.length, 1, text);
  for (const text of ["tencao", "aten rio", "atencao lago"]) assert.equal(found(search().find(1, text)).results.length, 0, text);
});

test("no text is an error, and signs are never a command of the search", async (context) => {
  const { search, inRoom } = await world(context);
  inRoom(`say "hello-world" OR NEAR the *river* 😀`);
  const one = [`"hello`, `"hello-world"`, "hello-world", "OR", "NEAR(", "river*", "*river", "-river", "r", "hello OR river", `river "`, "text:river", "river\0", "river 😀"];
  const none = ["", " ", "-", "*", `"`, "😀", "hello NOT river", "river AND hello", "a".repeat(100_000), "\u{D800}", "{river} lake"];
  assert.deepEqual(one.filter((text) => found(search().find(1, text)).results.length !== 1), ["text:river"]);
  assert.deepEqual(none.filter((text) => found(search().find(1, text)).results.length !== 0), []);
  assert.equal(wordsOf("a ".repeat(500)).length, longestSearch / 2);
});

test("bots and rooms are found by their name, before the texts, and one project never shows another", async (context) => {
  const { search, team, inRoom, sql } = await world(context);
  inRoom("the garden is green");
  sql("insert into message (project, author, text, created_ms, room) values (2, 'user', 'garden of two', 9000, 2)");
  assert.deepEqual(texts(search().find(1, "gard")), [["room", "garden plans"], ["message", "the garden is green"]]);
  assert.deepEqual(texts(search().find(2, "gard")), [["room", "garden two"], ["message", "garden of two"]]);
  assert.deepEqual(texts(search().find(1, "map")), [["bot", "maple"]]);
  assert.deepEqual(texts(search().find(1, "garden lake")), []);
  team().store.renameBot(1, "willow");
  assert.deepEqual([texts(search().find(1, "map")), texts(search().find(1, "will"))], [[], [["bot", "willow"]]]);
  assert.equal(search().find(3, "garden").kind, "projectNotFound");
});

test("the whole key of a card brings it first, and then the texts that have the key", async (context) => {
  const { search, board, inRoom, sql } = await world(context);
  for (let number = 1; number <= 20; number += 1) board().create({ ...noCard, title: `lamp ${number}`, details: number === 2 ? "see ONE-2 first" : "" });
  sql("insert into message (project, author, text, created_ms, room) values (1, 'user', 'ONE-20 waits', 9000, 1)");
  inRoom("ONE-2 is late");
  const keys = (text: string, project = 1) => found(search().find(project, text)).results.map(({ kind, place, piece }) => [kind, place.kind === "card" ? place.key : piece.text]);
  const others = [["message", "ONE-20 waits"], ["message", "ONE-2 is late"]];
  for (const text of ["ONE-2", "one-2", "  One-2 ", "ONE 2", " one  2 "]) assert.deepEqual(keys(text), [["card", "ONE-2"], ...others], text);
  assert.deepEqual(keys("ONE-20"), [["card", "ONE-20"], ["message", "ONE-20 waits"]]);
  for (const text of ["ONE-99", "ONE 99", "ONE-02", "ONE 02", "the ONE-2", "the ONE 2", "NONE-2", "NONE 2"]) assert.deepEqual(keys(text), [], text);
  const [first] = found(search().find(1, "ONE-3")).results;
  assert.deepEqual([first?.piece, first?.project], [{ text: "lamp 3", matches: [], isCutBefore: false, isCutAfter: false }, undefined]);
});

test("the number of a card alone brings it first, only from the project that is searched", async (context) => {
  const { search, board, inRoom, sql } = await world(context);
  board().create({ ...noCard, title: "old lamp" });
  board().create({ ...noCard, title: "12 lamps" });
  for (let number = 1; number <= 3; number += 1) board().create({ ...noCard, project: 2, title: `mirror ${number}` });
  inRoom("it took 2 days");
  const keys = (text: string, project = 1) => found(search().find(project, text)).results.map(({ kind, place, piece }) => [kind, place.kind === "card" ? place.key : piece.text]);
  for (const text of ["2", " 2 "]) assert.deepEqual(keys(text), [["card", "ONE-2"], ["message", "it took 2 days"]], text);
  assert.deepEqual(keys("12"), [["card", "ONE-2"]]);
  assert.deepEqual([keys("3"), keys("3", 2), keys("2", 2)], [[], [["card", "TWO-3"]], [["card", "TWO-2"]]]);
  for (const text of ["02", "2.", "-2", "0", "2 2", "9".repeat(16), "9".repeat(400)]) assert.equal(keys(text)[0]?.[0] === "card", false, text);
  sql("update card set removed_ms = 9000 where number = 2 and project = 1");
  assert.deepEqual(keys("2"), [["message", "it took 2 days"]]);
});

test("a key brings the card of another project, with the name of the project, and never a removed card", async (context) => {
  const { search, board, inRoom, sql } = await world(context);
  board().create({ ...noCard, project: 2, title: "old lamp" });
  inRoom("look at TWO-1");
  const kinds = () => found(search().find(1, "two-1")).results.map(({ kind, id, project }) => [kind, id, project]);
  assert.deepEqual(kinds(), [["card", 1, { id: 2, name: "two" }], ["message", 1, undefined]]);
  sql("update card set removed_ms = 9000 where id = 1");
  assert.deepEqual(kinds(), [["message", 1, undefined]]);
});

test("a card found by its key counts in the 20 results", async (context) => {
  const { search, board, inRoom } = await world(context);
  board().create({ ...noCard, title: "old lamp" });
  for (let count = 1; count < mostResults; count += 1) inRoom("ONE-1 again");
  const counted = () => (({ results, hasMore }) => [results[0]?.kind, results.length, hasMore])(found(search().find(1, "ONE-1")));
  assert.deepEqual(counted(), ["card", mostResults, false]);
  inRoom("ONE-1 again");
  assert.deepEqual(counted(), ["card", mostResults, true]);
});

test("with only messages or only cards, the 20 results are of that choice, and hasMore counts only them", async (context) => {
  const { search, board, inRoom, direct, clock } = await world(context);
  inRoom("garden one");
  direct("garden two", 1);
  for (let number = 1; number <= 50; number += 1) board().create({ ...noCard, title: `garden ${number}` });
  clock.now += 1;
  board().comment({ project: 1, number: 1 }, "garden comment");
  clock.now += 1;
  inRoom("garden three");
  const kinds = (only: "messages" | "cards" | null, text = "garden") => {
    const { results, hasMore } = found(search().find(1, text, only));
    return [[...new Set(results.map(({ kind }) => kind))].toSorted(), results.length, hasMore];
  };
  assert.deepEqual(kinds("messages"), [["message"], 3, false]);
  assert.deepEqual(kinds("cards"), [["card", "comment"], mostResults, true]);
  assert.deepEqual(kinds(null), [["card", "comment", "message", "room"], mostResults, true]);
  assert.deepEqual([kinds("cards", "maple"), kinds("messages", "maple"), kinds(null, "maple")], [[[], 0, false], [[], 0, false], [["bot"], 1, false]]);
});

test("a card found by its number comes with only cards, and not with only messages", async (context) => {
  const { search, board, inRoom } = await world(context);
  board().create({ ...noCard, title: "old lamp" });
  inRoom("ONE-1 again");
  const kinds = (only: "messages" | "cards", text: string) => found(search().find(1, text, only)).results.map(({ kind }) => kind);
  for (const text of ["ONE-1", "1"]) assert.deepEqual([kinds("cards", text), kinds("messages", text)], [["card"], ["message"]], text);
});

test("a changed card is found by its new title, and not by the old one", async (context) => {
  const { search, board } = await world(context);
  board().create({ ...noCard, title: "old lamp" });
  assert.deepEqual(texts(search().find(1, "lamp")), [["card", "old lamp"]]);
  assert.equal(board().change({ project: 1, number: 1 }, 1, { kind: "edit", title: "new mirror" }).kind, "changed");
  assert.deepEqual([texts(search().find(1, "lamp")), texts(search().find(1, "mirror"))], [[], [["card", "new mirror"]]]);
});

test("what was removed isn't found right after it, and a removed bot keeps its name on what it wrote in a room", async (context) => {
  const { search, team, board, inRoom, direct, sql } = await world(context);
  direct("river to maple", 1);
  direct("river to both", 1, 2);
  sql("insert into message (project, author, author_bot, text, created_ms, room) values (1, 'bot', 1, 'river in the room', 2000, 1)");
  sql("insert into message (project, author, author_bot, text, created_ms) values (1, 'bot', 1, 'river answer', 2001), (1, 'bot', 1, 'river from maple', 2002); insert into delivery (message, project, bot) values (5, 1, 2)");
  inRoom("river of the user");
  board().create({ ...noCard, title: "river card" });
  board().comment({ project: 1, number: 1 }, "river comment");
  assert.equal(found(search().find(1, "river")).results.length, 8);
  team().store.removeBot(1, 3000);
  assert.deepEqual(texts(search().find(1, "maple")), []);
  const { results } = found(search().find(1, "river"));
  assert.deepEqual(results.map(({ piece }) => piece.text).toSorted(), ["river card", "river comment", "river in the room", "river of the user", "river to both"]);
  assert.deepEqual(results.find(({ piece }) => piece.text === "river in the room")?.author, { kind: "bot", bot: 1, name: "maple", isRemoved: true });
  assert.deepEqual(results.find(({ piece }) => piece.text === "river to both")?.place, { kind: "conversation", bot: 2, name: "pebble" });
  team().rooms.removeRoom(1, 3001);
  board().change({ project: 1, number: 1 }, 1, { kind: "remove" });
  assert.deepEqual(team().search.find(1, ["river"], 9, null).map(({ kind }) => kind), ["message"]);
  assert.deepEqual(texts(search().find(1, "river")), [["message", "river to both"]]);
  assert.deepEqual(texts(search().find(1, "garden")), []);
});

test("the newest results come first, and the answer says when there are more", async (context) => {
  const { search, sql } = await world(context);
  const add = (count: number) => sql(`with recursive number (n) as (select 1 union all select n + 1 from number where n < ${count}) insert into message (project, author, text, created_ms, room) select 1, 'user', 'river ' || n, n, 1 from number`);
  add(mostResults);
  const first = found(search().find(1, "river"));
  assert.deepEqual([first.results.length, first.hasMore, first.results[0]?.piece.text], [mostResults, false, "river 20"]);
  add(mostResults + 10);
  const second = found(search().find(1, "river"));
  assert.deepEqual([second.results.length, second.hasMore, second.results[0]?.piece.text], [mostResults, true, "river 30"]);
});

test("a piece is around the first word and never cuts a letter", () => {
  const family = "👩‍👩‍👧‍👦";
  const accent = "e\u0301";
  for (let size = 0; size < 12; size += 1) {
    const text = `${"x".repeat(size)} ${family.repeat(40)} river ${"z".repeat(size % 2)}${accent.repeat(300)}`;
    const piece = pieceOf([text], ["river"]);
    const [[start, end] = [0, 0]] = piece.matches;
    assert.deepEqual([piece.text.slice(start, end), piece.isCutBefore, piece.isCutAfter, piece.text.isWellFormed()], ["river", true, true, true]);
    const [before = "", after = ""] = piece.text.split(" river ");
    assert.deepEqual([before.replaceAll(family, ""), after.replaceAll(accent, "")], ["", "z".repeat(size % 2)], String(size));
  }
  assert.deepEqual(pieceOf(["a", "one\nriver\tRÍVER riverside", "river"], ["river"]), { text: "one\nriver RÍVER riverside", matches: [[4, 9], [10, 15], [16, 25]], isCutBefore: false, isCutAfter: false });
});

const marked = ({ text, matches }: ReturnType<typeof pieceOf>) => matches.map(([start, end]) => text.slice(start, end));

test("a piece is where the most different words of the search are", () => {
  const filler = "a bag of soil and a box of seeds. ".repeat(20);
  const words = ["stock", "of", "seedlings"];
  const piece = pieceOf([`${filler}the stock of seedlings changes every day. ${filler}`], words);
  assert.match(piece.text, /the stock of seedlings changes every day/);
  assert.deepEqual(marked(piece).filter((word) => word !== "of"), ["stock", "seedlings"]);
  assert.deepEqual(marked(pieceOf([`${filler}all stock. ${filler}`], ["stock", "seedlings"])), ["stock"]);
  assert.match(pieceOf(["the stock", `${filler}the stock of seedlings`], words).text, /stock of seedlings$/);
});

test("with the same words, a piece is where they are closest, and then the first one", () => {
  const gap = "x ".repeat(200);
  const near = pieceOf([`red one two blue ${gap}red blue first ${gap}red blue second`], ["red", "blue"]);
  assert.match(near.text, /red blue first/);
  assert.doesNotMatch(near.text, /one two|second/);
  assert.match(pieceOf([`the lamp first ${gap}lamp second`], ["lamp"]).text, /^the lamp first/);
  assert.match(pieceOf([`red ${gap}blue`], ["red", "blue"]).text, /^red/);
  assert.deepEqual(marked(pieceOf([`red ${gap}reddish blue ${gap}`], ["blue", "red"])), ["reddish", "blue"]);
});

test("a piece keeps the line breaks, and its marks stay in their places", () => {
  const piece = pieceOf(["# plan\r\n- red\tlamp\n\n| blue |"], ["red", "blue"]);
  assert.deepEqual([piece.text, marked(piece)], ["# plan \n- red lamp\n\n| blue |", ["red", "blue"]]);
});

const timeOf = (length: number) => {
  const text = "de ".repeat(length / 3);
  return Math.min(...Array.from({ length: 5 }, () => {
    const start = performance.now();
    pieceOf([text], ["estoque", "de", "mudas"]);
    return performance.now() - start;
  }));
};

test("the time to choose a piece grows with the text, and not with the times that a word appears", () => {
  timeOf(100_000);
  const [small, large] = [timeOf(125_000), timeOf(1_000_000)];
  assert.ok(large < small * 24, `8 times the text took ${(large / small).toFixed(1)} times as long`);
});

test("a restored copy never shows the text of the numbers that it uses again", async (context) => {
  const { search, team, inRoom, reopen, file, folder } = await world(context);
  inRoom("before the copy");
  await team().store.copyDaily("2026-01-01");
  inRoom("lost lantern");
  inRoom("lost lighthouse");
  assert.equal(found(search().find(1, "lost")).results.length, 2);
  await reopen(() => {
    ["", "-wal", "-shm"].forEach((ending) => rmSync(file(`team.db${ending}`), { force: true }));
    copyFileSync(join(folder, "copies", "team-2026-01-01.db"), file("team.db"));
  });
  ["new anchor", "new bridge", "new candle"].forEach(inRoom);
  assert.deepEqual(texts(search().find(1, "lost")), []);
  assert.deepEqual(texts(search().find(1, "new")), [["message", "new candle"], ["message", "new bridge"], ["message", "new anchor"]]);
});

test("the index follows in parts, says when it isn't complete and goes on after a stop in the middle", async (context) => {
  const { team, search, inRoom, board, reopen } = await world(context);
  ["river one", "river two", "river three"].forEach(inRoom);
  ["river card", "river map"].forEach((title) => board().create({ ...noCard, title }));
  assert.equal(team().search.update(0), false);
  assert.deepEqual(team().search.find(1, ["river"], 9, null).map((result) => result.texts[0]), ["river one"]);
  await reopen();
  assert.deepEqual([team().search.update(0), team().search.update(0), team().search.update(0)], [false, false, true]);
  assert.equal(found(search().find(1, "river")).results.length, 5);
});

test("a write that is open in the database neither stops the search nor waits for it", async (context) => {
  const { search, inRoom, file } = await world(context);
  inRoom("river saved");
  withDatabase(file("team.db"), (writer) => {
    writer.exec("begin immediate; insert into message (project, author, text, created_ms, room) values (1, 'user', 'river open', 5000, 1)");
    assert.deepEqual(texts(search().find(1, "river")), [["message", "river saved"]]);
    writer.exec("commit");
  });
  assert.equal(found(search().find(1, "river")).results.length, 2);
});

test("only the user can open the files of the index, and the index is never written in the database of the team", async (context) => {
  const { search, inRoom, file, reopen } = await world(context);
  inRoom("river");
  search().find(1, "river");
  assert.deepEqual(["", "-wal", "-shm"].map((ending) => statSync(file(`search.db${ending}`)).mode & 0o777), [0o600, 0o600, 0o600]);
  assert.equal(withDatabase(file("team.db"), (database) => database.prepare("select count(*) as count from sqlite_schema where name like '%text%' or name = 'progress'").get()?.["count"]), 0);
  await reopen(() => assert.ok(!existsSync(file("search.db-wal"))));
});

function damageTables(path: string): void {
  const database = new DatabaseSync(path, { defensive: false });
  database.exec("update message_text_data set block = zeroblob(length(block))");
  database.close();
}

for (const [name, damage] of [
  ["isn't a database", (path: string) => writeFileSync(path, "x".repeat(9000))],
  ["has another format", (path: string) => writeIn(path, "pragma user_version = 99; delete from message_text")],
  ["lost a table", (path: string) => writeIn(path, "drop table message_text")],
  ["lost its progress", (path: string) => writeIn(path, "delete from progress")],
  ["has damaged tables", damageTables],
  ["is of another team", (path: string) => writeIn(path, "update progress set team = 'other'")],
  ["is ahead of the messages", (path: string) => writeIn(path, "update progress set message = 99")],
  ["is ahead of the cards", (path: string) => writeIn(path, "update progress set change = 99")],
] as const) {
  test(`an index that ${name} is made again, and nothing else notices`, async (context) => {
    const { search, board, inRoom, reopen, file, told } = await world(context);
    inRoom("river one");
    assert.equal(found(search().find(1, "river")).results.length, 1);
    await reopen(() => damage(file("search.db")));
    assert.equal(inRoom("river two").kind, "saved");
    board().create({ ...noCard, title: "river card" });
    assert.deepEqual(texts(search().find(1, "river")).toSorted(), [["card", "river card"], ["message", "river one"], ["message", "river two"]]);
    assert.deepEqual(told, []);
  });
}

for (const mode of [0, 0o400]) test(`with the mode ${mode.toString(8)} the search says why, messages are still saved, and it tries again only after a while`, async (context) => {
  const { search, inRoom, reopen, file, told, clock, ring, waiting } = await world(context);
  inRoom("river one");
  search().find(1, "river");
  await reopen(() => chmodSync(file("search.db"), mode));
  inRoom("river two");
  search().start();
  ring();
  assert.deepEqual([told, waiting()], [["noPermission"], 0]);
  assert.equal(inRoom("river three").kind, "saved");
  assert.deepEqual(search().find(1, "river"), { kind: "unavailable", problem: "noPermission" });
  ["", "-wal", "-shm"].map((ending) => file(`search.db${ending}`)).filter((path) => existsSync(path)).forEach((path) => chmodSync(path, 0o600));
  assert.equal(search().find(1, "river").kind, "unavailable");
  clock.now += retryAfterMilliseconds;
  assert.equal(found(search().find(1, "river")).results.length, 3);
  assert.deepEqual([told.length, waiting()], [1, 1]);
});

test("a link in the place of the index is refused, and what it points to stays as it was", async (context) => {
  for (const name of ["search.db", "search.db-wal", "search.db-shm", "search.db-journal"]) {
    const { search, file, place, inRoom } = await world(context);
    const target = join(place, "target");
    writeFileSync(target, "mine");
    symlinkSync(target, file(name));
    inRoom("river");
    assert.deepEqual(search().find(1, "river"), { kind: "unavailable", problem: "notAFile" }, name);
    assert.equal(readFileSync(target, "utf8"), "mine");
  }
});

test("making the index again deletes only its own files", async (context) => {
  const { search, inRoom, reopen, file } = await world(context);
  inRoom("river");
  search().find(1, "river");
  const others = ["search.db-old", "search.db.txt", "my-search.db"];
  await reopen(() => {
    others.forEach((name) => writeFileSync(file(name), "mine"));
    renameSync(file("search.db"), file("kept.db"));
    writeFileSync(file("search.db"), "x".repeat(9000));
  });
  assert.equal(found(search().find(1, "river")).results.length, 1);
  assert.deepEqual([...others, "kept.db"].filter((name) => !existsSync(file(name))), []);
});

function brokenStore(problem: () => Error | null) {
  const calls = { update: 0, remake: 0 };
  const store: SearchStore = {
    hasProject: () => true,
    names: () => [],
    message: () => null,
    update: () => {
      calls.update += 1;
      const error = problem();
      if (error) throw error;
      return true;
    },
    find: () => [],
    card: () => null,
    remake: () => void (calls.remake += 1),
  };
  return { store, calls };
}

test("an index that is damaged again and again is made once at the start and once in each search after the wait", async (context) => {
  const { SearchError } = await import("../server/core/ports/search.ts");
  let error: Error | null = new SearchError("damaged", "x");
  const { store, calls } = brokenStore(() => error);
  const clock = { now: 0 };
  let next: (() => void) | null = null;
  const search = createSearch({ store, now: () => clock.now, after: (_milliseconds, look) => ((next = look), () => void (next = null)), tell: () => undefined });
  const ring = () => {
    const look = next;
    next = null;
    look?.();
  };
  context.after(search.stop);
  search.start();
  ring();
  assert.deepEqual([calls, next], [{ update: 2, remake: 1 }, null]);
  for (let turn = 0; turn < 5; turn += 1) assert.equal(search.find(1, "river").kind, "unavailable");
  assert.deepEqual(calls, { update: 2, remake: 1 });
  clock.now += retryAfterMilliseconds;
  search.find(1, "river");
  assert.deepEqual(calls, { update: 4, remake: 2 });
  clock.now += retryAfterMilliseconds;
  error = null;
  assert.equal(search.find(1, "river").kind, "found");
  error = new SearchError("damaged", "x");
  clock.now += retryAfterMilliseconds;
  ring();
  assert.deepEqual([calls.remake, next], [2, null]);
});

test("an index that is damaged again in the same minute isn't made a second time, and nothing waits to look at it", async () => {
  const { SearchError } = await import("../server/core/ports/search.ts");
  const errors: (Error | null)[] = [new SearchError("damaged", "x"), null, new SearchError("damaged", "x")];
  const { store, calls } = brokenStore(() => errors.shift() ?? null);
  const waiting = new Set<() => void>();
  const search = createSearch({ store, now: () => 0, after: (_milliseconds, look) => (waiting.add(look), () => void waiting.delete(look)), tell: () => undefined });
  assert.deepEqual([search.find(1, "river").kind, waiting.size], ["found", 1]);
  assert.deepEqual([search.find(1, "river").kind, waiting.size, calls.remake], ["unavailable", 0, 1]);
});

test("a search doesn't make a full disk or another error worse", async () => {
  const { SearchError } = await import("../server/core/ports/search.ts");
  for (const [error, problem] of [[new SearchError("noSpace", "x"), "noSpace"], [new Error("SECRET"), "other"]] as const) {
    const { store, calls } = brokenStore(() => error);
    const search = createSearch({ store, now: () => 0, after: () => () => undefined, tell: () => undefined });
    assert.deepEqual(search.find(1, "river"), { kind: "unavailable", problem });
    assert.deepEqual(calls, { update: 1, remake: 0 });
  }
});

async function searchServer(context: TestContext, prepare: (folder: string) => void) {
  const session = fakeSession(context);
  const folder = join(session.folder, "team");
  const team = await openTeam({ rules: deliveryRules, folder, now: () => 1 });
  fill(team, session.folder);
  writeInRoom(team.rooms, 1, "the secretriver");
  await team.close();
  prepare(folder);
  const server = await run(context, session, { team: { folder } });
  const get = async (address: string) => {
    const response = await fetch(`${server.origin}/api/${address}`, { headers: { Authorization: `Bearer ${server.token}`, Origin: server.origin } });
    return { status: response.status, body: (await response.json()) as SearchAnswer & Partial<ErrorAnswer> };
  };
  return { ...server, get };
}

test("the route gives back the text that it searched, and the log never has it", { timeout: enough }, async (context) => {
  const { get, log } = await searchServer(context, () => undefined);
  const { status, body } = await get("search/1?text=%20SecretR%C3%ADver");
  assert.deepEqual([status, body.text, body.results.map(({ kind }) => kind), body.hasMore, body.isComplete], [200, " SecretRíver", ["message"], false, true]);
  assert.deepEqual((await get("search/1")).body, { text: "", results: [], hasMore: false, isComplete: true });
  assert.equal((await get(`search/1?text=${"%22".repeat(3000)}`)).status, 200);
  const chosen = async (only: string) => (({ status: code, body: { only: given, results, error } }) => [code, given, results?.map(({ kind }) => kind), error?.code])(await get(`search/1?text=secretriver&only=${only}`));
  assert.deepEqual([await chosen("messages"), await chosen("cards")], [[200, "messages", ["message"], undefined], [200, "cards", [], undefined]]);
  for (const only of ["", "Cards", "rooms"]) assert.deepEqual(await chosen(only), [400, undefined, undefined, "wrong_choice"], only);
  assert.deepEqual([(await get("search/9?text=secretriver")).body.error?.code, (await get("search/x?text=secretriver")).status], ["project_not_found", 404]);
  assert.deepEqual([(await get("search/1/messages/1?bot=1")).body.error?.code, (await get("search/1/messages/x?bot=1")).status, (await get("search/1/messages/1")).status], ["message_not_found", 404, 404]);
  assert.match(log(), /GET \/api\/search\/:project 200/);
  assert.doesNotMatch(log(), /secretr|text=/i);
});

test("a server whose index can't be opened starts, answers everything else and says why the search doesn't work", { timeout: enough }, async (context) => {
  const { get, log } = await searchServer(context, (folder) => mkdirSync(join(folder, "search.db")));
  const { status, body } = await get("search/1?text=secretriver");
  assert.deepEqual([status, body.error?.code], [503, "search_unavailable"]);
  assert.match(body.error?.message ?? "", /search\.db .* is a link or a folder/);
  assert.equal((await get("rooms/1/messages")).status, 200);
  assert.match(log(), /The search stopped, and the rest goes on: notAFile/);
});
