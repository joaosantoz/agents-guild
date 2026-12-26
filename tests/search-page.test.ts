import assert from "node:assert/strict";
import test from "node:test";
import type { SearchAnswer, SearchChoice, SearchResult } from "../contract/search.ts";
import { keptCaret } from "../web/search/caret.ts";
import { createSearchModel, longestWaitMilliseconds, repeatAfterMilliseconds } from "../web/search/model.ts";
import { searchRequests, type Sent } from "../web/search/requests.ts";
import { opensSearch, type Pressed, shortcutText } from "../web/search/shortcut.ts";
import { plainPiece, savedText, segmentsOf, statusText, whereText } from "../web/search/text.ts";

const settle = () => new Promise((resolve) => setImmediate(resolve));
const result = (id: number, changes: Partial<SearchResult> = {}): SearchResult => ({ kind: "message", id, place: { kind: "room", room: 1, name: "garden" }, author: { kind: "user" }, atMilliseconds: 0, piece: { text: "river", matches: [], isCutBefore: false, isCutAfter: false }, ...changes });
const answered = (text: string, ...ids: readonly number[]): Sent<SearchAnswer> => ({ kind: "done", answer: { text, results: ids.map((id) => result(id)), hasMore: false, isComplete: true } });
const unfinished = (text: string, ...ids: readonly number[]): Sent<SearchAnswer> => ({ kind: "done", answer: { text, results: ids.map((id) => result(id)), hasMore: false, isComplete: false } });

function world() {
  const asked: { readonly project: number; readonly text: string; readonly only: SearchChoice | null; readonly answer: (sent: Sent<SearchAnswer>) => Promise<unknown> }[] = [];
  const timers = new Set<() => void>();
  const pauses = new Set<() => void>();
  const model = createSearchModel(
    (project, text, only) => new Promise((resolve) => void asked.push({ project, text, only, answer: (sent) => (resolve(sent), settle()) })),
    (milliseconds, run) => {
      const waiting = milliseconds === repeatAfterMilliseconds ? pauses : timers;
      assert.ok(waiting === pauses || milliseconds === longestWaitMilliseconds);
      waiting.add(run);
      return () => void waiting.delete(run);
    },
    (value) => ({ value }),
  );
  model.choose(1);
  const pause = () => {
    const due = [...pauses];
    pauses.clear();
    due.forEach((run) => run());
  };
  return { model, asked, timers, pauses, pause, last: () => asked.at(-1) ?? assert.fail("nothing was asked"), ids: () => model.finding.value.answer?.results.map(({ id }) => id) ?? null };
}

test("one search runs at a time, and the newest text is searched after it", async () => {
  const { model, asked, ids, last } = world();
  ["r", "ri", "riv"].forEach(model.write);
  assert.deepEqual(asked.map(({ text }) => text), ["r"]);
  await last().answer(answered("r", 1));
  assert.deepEqual([asked.map(({ text }) => text), ids()], [["r", "riv"], null]);
  await last().answer(answered("riv", 2));
  assert.deepEqual([ids(), asked.length], [[2], 2]);
});

test("while some texts aren't in the search yet, it asks again by itself after a pause, until the answer is complete", async () => {
  const { model, asked, pauses, pause, ids, last } = world();
  model.write("river");
  await last().answer(unfinished("river"));
  assert.deepEqual([ids(), asked.length, pauses.size], [[], 1, 1]);
  pause();
  await last().answer(unfinished("river", 7, 8));
  model.move(1);
  pause();
  await last().answer(answered("river", 6, 7, 8));
  assert.deepEqual([ids(), model.toOpen()?.id, asked.length, pauses.size], [[6, 7, 8], 8, 3, 0]);
});

test("another text, another project, an erased text or a closed search asks nothing more for the old one", async () => {
  const changes: Readonly<Record<string, (model: ReturnType<typeof world>["model"]) => void>> = {
    text: (model) => model.write("rain"), project: (model) => model.choose(2), erased: (model) => model.write(""), closed: (model) => model.close(),
  };
  for (const [name, change] of Object.entries(changes)) {
    const [waiting, asking] = [world(), world()];
    waiting.model.write("river");
    await waiting.last().answer(unfinished("river"));
    change(waiting.model);
    assert.equal(waiting.pauses.size, 0, name);
    asking.model.write("river");
    const first = asking.last();
    change(asking.model);
    await first.answer(unfinished("river"));
    assert.equal(asking.pauses.size, 0, name);
  }
});

test("a question that it asked by itself and failed keeps the results, and stops", async () => {
  for (const isLate of [true, false]) {
    const { model, timers, pauses, pause, ids, last } = world();
    model.write("river");
    await last().answer(unfinished("river", 7));
    pause();
    if (isLate) timers.forEach((run) => run());
    await last().answer({ kind: "refused", message: "No." });
    assert.deepEqual([ids(), model.finding.value.problem, pauses.size], [[7], "", 0]);
  }
});

test("an older answer never replaces the results of a newer text", async () => {
  const { model, asked, timers, ids, last } = world();
  model.write("old");
  timers.forEach((run) => run());
  await asked[0]?.answer(answered("old", 1));
  assert.match(model.finding.value.problem, /too long/);
  void model.askAgain();
  timers.forEach((run) => run());
  model.write("new");
  await last().answer(answered("new", 2));
  await asked[1]?.answer(answered("old", 1));
  assert.deepEqual([ids(), model.finding.value.problem, timers.size], [[2], "", 0]);
});

test("an answer that arrives after the text was erased or the project changed is dropped", async () => {
  const { model, asked, ids, last } = world();
  model.write("river");
  model.write("");
  await last().answer(answered("river", 1));
  assert.deepEqual([ids(), asked.length], [null, 1]);
  model.write("river");
  const first = last();
  model.choose(2);
  assert.equal(last().project, 2);
  await last().answer(answered("river", 5));
  await first.answer(answered("river", 4));
  assert.deepEqual(ids(), [5]);
});

test("the arrows stay inside the results, and only a result of the present text opens", async () => {
  const { model, last } = world();
  model.move(1);
  assert.equal(model.toOpen(), null);
  model.write("river");
  await last().answer(answered("river", 7, 8));
  assert.equal(model.toOpen()?.id, 7);
  model.move(-1);
  assert.equal(model.toOpen()?.id, 7);
  model.move(1);
  model.move(1);
  assert.equal(model.toOpen()?.id, 8);
  model.write("rivers");
  assert.equal(model.toOpen(), null);
  await last().answer(answered("rivers", 9, 10));
  assert.equal(model.toOpen()?.id, 9);
});

test("a refused search says why, and can be asked again", async () => {
  const { model, last, ids, asked } = world();
  model.write("river");
  await last().answer({ kind: "refused", message: "the disk is full" });
  assert.deepEqual([model.finding.value.problem, ids()], ["the disk is full", null]);
  void model.askAgain();
  await last().answer(answered("river", 1));
  assert.deepEqual([model.finding.value.problem, ids(), asked.length], ["", [1], 2]);
});

test("the text goes in the address with its signs, and a problem has words", async () => {
  const paths: string[] = [];
  const requests = (response: () => Promise<Response>) => searchRequests((path) => (paths.push(path), response()));
  await requests(async () => Response.json({})).find(1, `"a" & b*?`, null);
  await requests(async () => Response.json({})).message(1, 2, 3);
  assert.deepEqual([new URL(paths[0] ?? "", "http://x").searchParams.get("text"), paths[1]], [`"a" & b*?`, "/api/search/1/messages/3?bot=2"]);
  assert.deepEqual(await requests(async () => Response.json({ error: { code: "x", message: "why" } }, { status: 503 })).find(1, "a", null), { kind: "refused", message: "why" });
  assert.equal((await requests(() => Promise.reject(new Error("x"))).find(1, "a", null)).kind, "refused");
});

test("the matches are marked and a cut piece says so", () => {
  assert.deepEqual(segmentsOf({ text: "a river RIVER b", matches: [[2, 7], [8, 13]], isCutBefore: true, isCutAfter: true }).map(({ text, isMatch }) => (isMatch ? `[${text}]` : text)), ["…", "a ", "[river]", " ", "[RIVER]", " b…"]);
  assert.deepEqual(segmentsOf({ text: "plain", matches: [], isCutBefore: false, isCutAfter: false }), [{ text: "plain", isMatch: false }]);
});

test("a piece loses the signs of its format, and the marks stay on their words", () => {
  const author = { kind: "bot", bot: 2, name: "pebble", isRemoved: false } as const;
  const shown = (text: string, wanted: readonly string[], by: SearchResult["author"] = author) => {
    const matches = wanted.map((word) => [text.indexOf(word), text.indexOf(word) + word.length] as const);
    return segmentsOf(plainPiece({ author: by, piece: { text, matches, isCutBefore: true, isCutAfter: true } })).map(({ text: part, isMatch }) => (isMatch ? `[${part}]` : part)).join("");
  };
  assert.equal(shown("old** `pots`\n## The **roses** 🌹 of\n| a | roses |\n|---|---|\n| b | ferns |\n and **the", ["roses", "ferns"]), "…old pots The [roses] 🌹 of a [roses] b [ferns] and the…");
  assert.equal(shown("2 * 3 and snake_case of roses", ["roses"]), "…2 * 3 and snake_case of [roses]…");
  assert.equal(shown("**Look** [here](https://roses.example)", ["roses"]), "…**Look** [here](https://[roses].example)…");
  assert.equal(shown("**my** roses", ["roses"], { kind: "user" }), "…**my** [roses]…");
});

test("each result says where it is and who wrote it", () => {
  const card = { kind: "card", number: 1, key: "ONE-1", title: "cross it" } as const;
  const bot = { kind: "bot", bot: 2, name: "pebble", isRemoved: true } as const;
  const starts = [
    [result(1), "Room garden · You · "],
    [result(1, { place: { kind: "conversation", bot: 1, name: "maple" }, author: { ...bot, isRemoved: false } }), "Conversation of maple · pebble · "],
    [result(1, { kind: "card", place: card }), "ONE-1 cross it · You · "],
    [result(1, { kind: "card", place: card, project: { id: 2, name: "two" } }), "ONE-1 cross it · Project two · You · "],
    [result(1, { kind: "comment", place: card, author: bot }), "Comment on ONE-1 cross it · pebble (removed) · "],
  ] as const;
  starts.forEach(([shown, start]) => assert.ok(whereText(shown, 0).startsWith(start), whereText(shown, 0)));
  assert.deepEqual([whereText(result(1, { kind: "bot", author: null }), 0), whereText(result(1, { kind: "room", author: null }), 0)], ["Bot", "Room"]);
});

const status = (text: string, changes: Partial<SearchAnswer> | null, problem = "") => statusText({ text, only: null, problem, selected: 0, answer: changes && { text, results: [], hasMore: false, isComplete: true, ...changes } });

test("the page says when nothing was found and when there are more", () => {
  assert.deepEqual([status("", null), status("a", null), status("a", null, "why"), status("a", {}), status("ab", { text: "a" })], ["", "Searching…", "", "Nothing was found.", "Searching…"]);
  assert.deepEqual([status("a", { results: [result(1)] }), status("a", { results: [result(1), result(2)] })], ["1 result.", "2 results."]);
  assert.match(status("a", { results: [result(1), result(2)], hasMore: true }), /^The first 2 results/);
});

test("the shortcut never takes a key that a terminal would receive", () => {
  const key: Pressed = { key: "k", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, isComposing: false };
  const places = [[true, true], [true, false], [false, true], [false, false]].map(([isApple = false, isInTerminal = false]) => ({ isApple, isInTerminal }));
  const opens = (changes: Partial<Pressed>) => places.map((place) => opensSearch({ ...key, ...changes }, place));
  assert.deepEqual(opens({ metaKey: true }), [true, true, false, false]);
  assert.deepEqual(opens({ ctrlKey: true }), [false, false, false, true]);
  for (const other of [{}, { metaKey: true, ctrlKey: true }, { ctrlKey: true, metaKey: true, key: "j" }]) assert.deepEqual(opens(other), [false, false, false, false]);
  for (const extra of [{ altKey: true }, { shiftKey: true }, { repeat: true }, { isComposing: true }, { key: "j" }]) assert.deepEqual([...opens({ metaKey: true, ...extra }), ...opens({ ctrlKey: true, ...extra })].includes(true), false);
  assert.match(shortcutText(false), /except in a terminal/);
  assert.match(shortcutText(true), /terminal, which never receives/);
});

test("the saved text of a message says when it isn't whole", () => {
  const piece = { text: "a river", matches: [], isCutBefore: true, isCutAfter: false };
  const saved = (cutFrom: number | null) => savedText({ kind: "done", answer: { text: "the river", cutFrom, target: null } }, piece);
  assert.deepEqual(saved(null), { text: "the river", note: "" });
  assert.match(saved(70_000).note, /70,000 characters/);
  const refused = savedText({ kind: "refused", message: "Why." }, piece);
  assert.deepEqual([refused.text, refused.note], ["…a river", "Only the piece from the search is shown. Why."]);
  assert.equal(savedText({ kind: "refused", message: "Why." }, piece, "quote").note, "Only the piece from the quote is shown. Why.");
});

test("the caret goes back to its place only in the field that has the focus again", () => {
  const places: unknown[] = [];
  const field = { selectionStart: 9, selectionEnd: 13, selectionDirection: "backward", setSelectionRange: (...place: readonly unknown[]) => void places.push(place) };
  let focused: object | null = field;
  const restore = keptCaret(() => focused);
  Object.assign(field, { selectionStart: 0, selectionEnd: 0 });
  focused = {};
  restore();
  assert.deepEqual(places, []);
  focused = field;
  restore();
  assert.deepEqual(places, [[9, 13, "backward"]]);
  for (const other of [null, {}, { ...field, selectionStart: null }]) keptCaret(() => other)();
  assert.equal(places.length, 1);
});

test("a choice searches again at once, a late answer of the earlier choice doesn't count, and what was found can't be opened until then", async () => {
  const { model, asked, ids, last } = world();
  model.write("river");
  await last().answer(answered("river", 1));
  model.narrow("cards");
  const ofCards = last();
  assert.deepEqual([ids(), model.toOpen()], [[1], null]);
  model.narrow("messages");
  model.narrow("messages");
  await ofCards.answer(answered("river", 2));
  assert.deepEqual(ids(), [1]);
  await last().answer(answered("river", 3));
  assert.deepEqual([ids(), model.toOpen()?.id, asked.map(({ only }) => only)], [[3], 3, [null, "cards", "messages"]]);
  model.write("");
  model.choose(2);
  model.write("sea");
  assert.deepEqual([last().project, last().only], [2, "messages"]);
});

test("the request has the choice, and none for everything", async () => {
  const paths: string[] = [];
  const { find } = searchRequests(async (path) => (paths.push(path), new Response("{}")));
  await find(1, "a", null);
  await find(1, "a", "cards");
  assert.deepEqual(paths, ["/api/search/1?text=a", "/api/search/1?text=a&only=cards"]);
});

const found = (text: string, isCutAfter = false, kind: "card" | "comment" = "card") =>
  whereText(result(1, { kind, author: null, place: { kind: "card", number: 12, key: "ORC-12", title: "Water the pear tree" }, piece: { text, matches: [], isCutBefore: false, isCutAfter } }), 0);

test("a card found by its title has only its key above the title, and one found by another text has the title too", () => {
  assert.deepEqual([found("Water the pear tree"), found("Water the pear", true)], ["ORC-12", "ORC-12"]);
  assert.deepEqual([found("tree"), found("Bring a ladder"), found("Water the pear tree", false, "comment")], ["ORC-12 Water the pear tree", "ORC-12 Water the pear tree", "Comment on ORC-12 Water the pear tree"]);
});
