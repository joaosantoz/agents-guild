import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import test, { type TestContext } from "node:test";
import type { BoardListAnswer, CardAnswer, CardDetailsView, FilteredDoneAnswer } from "../contract/board.ts";
import type { ErrorAnswer } from "../contract/requests.ts";
import type { BoardStore } from "../server/core/ports/board.ts";
import type { ResultStore } from "../server/core/ports/results.ts";
import { announced } from "../server/core/team/board-page.ts";
import { run } from "./running.ts";
import { fakeSession, until } from "./sessions.ts";
import { writeIn } from "./team-folders.ts";

type Answered = Partial<ErrorAnswer> & { readonly card?: CardDetailsView | null };

const proposal = (changes: object = {}) => ({ id: crypto.randomUUID(), title: "Example", details: "", doneWhen: "", priority: null, cardKind: null, bot: null, ...changes });

const written = () => "answer";
const numbersOf = (answer: BoardListAnswer) => [answer.lines.map(({ number }) => number), answer.doneCount];

async function boardServer(context: TestContext) {
  const session = fakeSession(context);
  const { folder } = session;
  ["ant", "bay", "home"].forEach((name) => mkdirSync(`${folder}/${name}`));
  const environment = { ...session.options.environment, HOME: `${folder}/home` };
  const server = await run(context, { ...session, options: { ...session.options, environment } }, { team: { folder: `${folder}/team` }, agents: { droid: [`${folder}/droid`], claude: ["claude"] } });
  const headers = { Authorization: `Bearer ${server.token}`, Origin: server.origin, "Content-Type": "application/json" };
  const send = async (path: string, body?: object, sent: Readonly<Record<string, string>> = headers) => {
    const response = await fetch(`${server.origin}/api/${path}`, body ? { method: "POST", headers: sent, body: JSON.stringify(body) } : { headers: sent });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : {}) as Answered };
  };
  const statusOf = async (path: string, body?: object) => {
    const { status, body: answer } = await send(path, body);
    return answer.error ? `${status} ${answer.error.code}` : String(status);
  };
  await send("team/projects", { name: "one", cardPrefix: "ONE" });
  await send("team/projects", { name: "two", cardPrefix: "TWO" });
  for (const [name, project] of [["ant", 1], ["bay", 2]] as const) await send("team/bots", { project, name, agent: "claude", folder: `${folder}/${name}`, description: "", reusesFolder: false });
  const list = async (project = 1, query = "") => (await send(`board/${project}${query}`)).body as unknown as BoardListAnswer;
  const open = async (number: number) => (await send(`board/1/cards/${number}`)).body as unknown as CardAnswer;
  return { ...server, folder, send, statusOf, list, open };
}

test("a card and a comment sent twice are written once, and another with the same identifier is refused", async (context) => {
  const { send, statusOf, list, open, log } = await boardServer(context);
  const card = proposal({ title: "SECRET", details: "<img src=x>" });
  const first = await send("board/1/cards", card);
  const second = await send("board/1/cards", card);
  assert.deepEqual([first.status, first.body.card?.number, second], [201, 1, first]);
  assert.equal(await statusOf("board/1/cards", { ...card, title: "other" }), "409 request_reused");
  const comment = { id: "c1", text: "once" };
  assert.deepEqual([await statusOf("board/1/cards/1/comment", comment), await statusOf("board/1/cards/1/comment", comment)], ["204", "204"]);
  assert.deepEqual([(await list()).lines.length, (await open(1)).history.map(({ field, author }) => `${author.kind} ${field}`)], [1, ["user created", "user comment"]]);
  assert.equal((await open(1)).card.details, "<img src=x>");
  assert.ok(!log().includes("SECRET"));
});

test("the filter of Done arrives from the page, and one that isn't of the board is refused", async (context) => {
  const { send, statusOf } = await boardServer(context);
  for (const [title, priority] of [["Café & milk", "high"], ["Cafe later", null], ["Other", "high"]] as const) await send("board/1/cards", proposal({ title, priority }));
  for (const number of [1, 2, 3]) assert.equal(await statusOf(`board/1/cards/${number}/move`, { version: 1, place: "done", before: null }), "200");
  const found = async (query: string) => {
    const { lines, matchCount, doneCount } = (await send(`board/1/done${query}`)).body as unknown as FilteredDoneAnswer;
    return [lines.map(({ number }) => number), matchCount, doneCount];
  };
  assert.deepEqual([await found(""), await found("?text=cafe&shown=1"), await found("?text=caf%C3%A9%20%26&bot=none&epic=none&priority=high"), await found("?bot=7")], [[[3, 2, 1], 3, 3], [[2], 2, 3], [[1], 1, 3], [[], 0, 3]]);
  for (const wrong of ["bot=x", "epic=-1", "priority=most", `text=${"a".repeat(1001)}`]) assert.equal(await statusOf(`board/1/done?${wrong}`), "400 filter_refused");
  assert.deepEqual([await statusOf("board/9/done"), await statusOf("board/x/done")], ["404 project_not_found", "404 project_not_found"]);
});

test("a change with an old version is refused with the present card, and writes nothing", async (context) => {
  const { send, open, statusOf } = await boardServer(context);
  await send("board/1/cards", proposal());
  assert.equal((await send("board/1/cards/1/edit", { version: 1, title: "New" })).body.card?.version, 2);
  const stale = await send("board/1/cards/1/edit", { version: 1, details: "lost" });
  assert.deepEqual([stale.status, stale.body.error?.code, stale.body.card?.title, stale.body.card?.version], [409, "stale", "New", 2]);
  assert.deepEqual([(await open(1)).card.details, await statusOf("board/1/cards/1/approve", { version: 1 })], ["", "409 stale"]);
  assert.deepEqual([(await send("board/1/cards/1/edit", { version: 2, title: "New" })).status, (await send("board/1/cards/1/approve", { version: 2 })).body.card?.approval?.author.kind], [200, "user"]);
  assert.equal(await statusOf("board/1/cards/1/remove", { version: 3 }), "200");
  assert.equal(await statusOf("board/1/cards/1"), "404 card_not_found");
});

test("Done gives the cards that got there last, and the others when asked", async (context) => {
  const { send, list } = await boardServer(context);
  for (const title of ["a", "b", "c", "d"]) await send("board/1/cards", proposal({ title }));
  for (const number of [2, 3, 1]) await send(`board/1/cards/${number}/move`, { version: 1, place: "done", before: null });
  assert.deepEqual(numbersOf(await list(1, "?done=2")), [[4, 1, 3], 3]);
  assert.deepEqual(numbersOf(await list()), [[4, 1, 3, 2], 3]);
  assert.deepEqual(numbersOf(await list(2)), [[], 0]);
});

test("only the page gives and takes manage the board, to a bot of the project", async (context) => {
  const { origin, send, statusOf, list, states } = await boardServer(context);
  const path = "board/bots/1/manager";
  const give = { project: 1, isManager: true };
  assert.equal((await send(path, give, { "Content-Type": "application/json", Origin: origin })).status, 401);
  assert.equal((await send(path, give, { "Content-Type": "application/json", Authorization: "Bearer wrong", Origin: "http://example.com" })).status, 403);
  assert.deepEqual([await statusOf("board/bots/2/manager", give), await statusOf("board/bots/9/manager", give), await statusOf(path, { project: 2, isManager: true }), await statusOf(path, { project: 1 })], ["404 bot_not_found", "404 bot_not_found", "404 bot_not_found", "400 invalid_body"]);
  assert.deepEqual((await list()).managers, []);
  const before = states.at(-1)?.board;
  assert.equal(await statusOf(path, give), "204");
  assert.deepEqual((await list()).managers, [1]);
  await until(() => states.at(-1)?.board !== before);
  await send("team/bots/1/remove", {});
  assert.equal(await statusOf(path, give), "404 bot_not_found");
});

test("the mark of the board changes with every write, and a request that isn't right writes none", async (context) => {
  const { send, statusOf, states } = await boardServer(context);
  await until(() => states.at(-1)?.board === "0:");
  await send("board/1/cards", proposal());
  await until(() => states.at(-1)?.board === "1:");
  await send("board/1/cards/1/comment", { id: "c", text: "x" });
  await until(() => states.at(-1)?.board === "2:");
  const wrong = [{ title: 1 }, { priority: "now" }, { cardKind: "x" }, { bot: "1" }, { bot: 0 }, { id: "" }].map((changes) => statusOf("board/1/cards", proposal(changes)));
  assert.deepEqual(await Promise.all(wrong), Array.from({ length: 6 }, () => "400 invalid_body"));
  const actions = [["edit", {}], ["edit", { version: 1, details: 2 }], ["move", { version: 1, place: "later", before: null }], ["fix", { version: 1 }], ["assign", { version: 1 }], ["approve", { version: 1, reason: 2 }]] as const;
  assert.deepEqual(await Promise.all(actions.map(([action, body]) => statusOf(`board/1/cards/1/${action}`, body))), Array.from({ length: 6 }, () => "400 invalid_body"));
  assert.deepEqual([await statusOf("board/1/cards/1/constructor", { version: 1 }), await statusOf("board/9"), await statusOf("board/9/cards", proposal()), await statusOf("board/1/cards/x")], ["404 not_found", "404 project_not_found", "404 project_not_found", "404 card_not_found"]);
  assert.equal(await statusOf("board/1/cards", proposal({ title: " " })), "400 text_refused");
  assert.equal(states.at(-1)?.board, "2:");
});

test("the page creates, renames and removes an epic, and puts cards in it", async (context) => {
  const { send, statusOf, list, open, states } = await boardServer(context);
  const sent = { id: "e1", name: " Invoices " };
  const created = await send("board/1/epics", sent);
  assert.deepEqual([created.status, created.body, await send("board/1/epics", sent)], [201, { epic: { id: 1, name: "Invoices", cardCount: 0, doneCount: 0 } }, created]);
  assert.equal((await send("board/1/cards", proposal({ epic: 1 }))).body.card?.epic, 1);
  await send("board/1/cards", proposal());
  assert.deepEqual([(await send("board/1/cards/2/epic", { epic: 1 })).body.card?.version, await statusOf("board/1/cards/2/epic", { epic: 1 })], [1, "200"]);
  await send("board/1/cards/2/move", { version: 1, place: "done", before: null });
  const board = await list(1, "?done=0");
  assert.deepEqual([board.epics, board.lines.map(({ epic }) => epic)], [[{ id: 1, name: "Invoices", cardCount: 2, doneCount: 1 }], [1, 1]]);
  assert.deepEqual([(await send("board/1/epics/1/rename", { name: "Bills" })).body, await statusOf("board/1/epics/1/rename", { name: "Bills" })], [{ epic: { id: 1, name: "Bills", cardCount: 2, doneCount: 1 } }, "200"]);
  await until(() => states.at(-1)?.board === "7:");
  assert.equal(await statusOf("board/1/epics/1/remove", {}), "204");
  assert.deepEqual([(await list()).epics, (await open(1)).card.epic, (await open(1)).history.map(({ source, id, field }) => `${source} ${id} ${field}`)], [[], null, ["change 1 created", "epic 1 epic", "epic 3 epic_removed"]]);
});

test("each wrong request about an epic has its answer, and writes nothing", async (context) => {
  const { send, statusOf, list } = await boardServer(context);
  await send("board/1/cards", proposal());
  await send("board/1/epics", { id: "e1", name: "Invoices" });
  await send("board/2/epics", { id: "e2", name: "Other" });
  const asked: readonly (readonly [string, object, string])[] = [
    ["1/epics", { id: "e3", name: "INVOICES" }, "409 epic_name_taken"],
    ["1/epics", { id: "e1", name: "Accounts" }, "409 request_reused"],
    ["1/epics", { id: "e4", name: " " }, "400 text_refused"],
    ["1/epics", { id: "e5" }, "400 invalid_body"],
    ["1/epics", { name: "Accounts" }, "400 invalid_body"],
    ["9/epics", { id: "e6", name: "Accounts" }, "404 project_not_found"],
    ["1/epics/2/rename", { name: "Accounts" }, "404 epic_not_found"],
    ["1/epics/1/rename", {}, "400 invalid_body"],
    ["1/epics/2/remove", {}, "404 epic_not_found"],
    ["1/epics/x/remove", {}, "404 epic_not_found"],
    ["1/cards/1/epic", { epic: 2 }, "404 epic_not_found"],
    ["1/cards/1/epic", {}, "400 invalid_body"],
    ["1/cards/9/epic", { epic: 1 }, "404 card_not_found"],
    ["1/cards", proposal({ epic: 2 }), "404 epic_not_found"],
    ["1/cards", proposal({ epic: "1" }), "400 invalid_body"],
  ];
  const before = await list();
  assert.deepEqual(await Promise.all(asked.map(([path, body]) => statusOf(`board/${path}`, body))), asked.map(([, , status]) => status));
  assert.deepEqual({ ...(await list()), nowMilliseconds: before.nowMilliseconds }, before);
});

test("every write of the store, from the page or from a command, says that the board changed, and a read doesn't", () => {
  let told = 0;
  const store = announced({ create: written, change: written, comment: written, changeEpic: written, putInEpic: written, setManager: written, cards: written } as unknown as BoardStore & ResultStore, () => (told += 1));
  const writes = [store.create, store.change, store.comment, store.changeEpic, store.putInEpic, store.setManager] as unknown as readonly (() => string)[];
  assert.deepEqual([writes.map((write) => write()), told], [Array.from({ length: 6 }, () => "answer"), 6]);
  store.cards(1, {});
  assert.equal(told, 6);
});

test("the labels say the title and the column of the keys that exist, of any project", async (context) => {
  const { send } = await boardServer(context);
  await send("board/1/cards", proposal({ title: "first" }));
  await send("board/2/cards", proposal({ title: "other" }));
  await send("board/1/cards", proposal({ title: "gone" }));
  await send("board/1/cards/2/remove", { version: 1 });
  const answer = (await send("board/labels?key=ONE-1&key=TWO-1&key=ONE-2&key=ONE-9&key=NOT-1&key=x")).body as unknown as { labels: object[] };
  assert.deepEqual(answer.labels, [
    { key: "ONE-1", project: 1, number: 1, title: "first", place: "backlog" },
    { key: "TWO-1", project: 2, number: 1, title: "other", place: "backlog" },
  ]);
});

test("the labels take each key whole, commas and spaces included, and at most 100", async (context) => {
  const { send } = await boardServer(context);
  await send("team/projects", { name: "three", cardPrefix: "A,B C" });
  await send("board/3/cards", proposal({ title: "third" }));
  const asked = async (keys: readonly string[]) => ((await send(`board/labels?${new URLSearchParams(keys.map((key): [string, string] => ["key", key]))}`)).body as unknown as { labels: { key: string }[] }).labels.map(({ key }) => key);
  const unknown = Array.from({ length: 100 }, (_, index) => `ONE-${index + 1}`);
  assert.deepEqual([await asked(["A,B C-1"]), await asked([...unknown.slice(1), "A,B C-1"]), await asked([...unknown, "A,B C-1"])], [["A,B C-1"], ["A,B C-1"], []]);
});

test("the change of the bot of a card with an open run is refused, and the code says if the run still waits", async (context) => {
  const { send, statusOf, folder } = await boardServer(context);
  await send("board/1/cards", proposal({ bot: 1 }));
  const path = `${folder}/team/team.db`;
  writeIn(path, "insert into card_run (card, project, bot, card_version, started_ms) values (1, 1, 1, 1, 1); insert into message (project, author, text, created_ms, run) values (1, 'app', 'x', 1, 1)");
  const assign = { version: 1, bot: null };
  assert.equal(await statusOf("board/1/cards/1/assign", assign), "409 run_open");
  writeIn(path, "insert into delivery (message, project, bot) values (1, 1, 1)");
  assert.equal(await statusOf("board/1/cards/1/assign", assign), "409 run_waiting");
});
