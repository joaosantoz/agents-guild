import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { Caller } from "../server/core/ports/board.ts";
import { type CardRequest, createBoard, type EpicRequest } from "../server/core/team/board.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { changeAnchor, changeText } from "../web/board/text.ts";
import { rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";

const user: Caller = { kind: "user" };
const [maple, biscuit, manager, pebble]: readonly Caller[] = [1, 2, 3, 4].map((bot) => ({ kind: "bot", bot }) as const);
const tables = ["epic", "card_epic", "card_epic_change", "card", "card_change"];

async function place(context: TestContext) {
  const folder = temporaryFolder(context);
  const { store, board: cards, boardPage, close } = await openTeam({ rules: deliveryRules, folder: join(folder, "team"), now: () => 1 });
  context.after(close);
  ["one", "two"].forEach((name) => store.createProject({ name, cardPrefix: name.toUpperCase() }));
  [["maple", 1], ["biscuit", 1], ["manager", 1], ["pebble", 2]].forEach(([name, project]) => {
    mkdirSync(join(folder, String(name)));
    store.createBot({ project: Number(project), name: String(name), agent: "claude", folder: join(folder, String(name)), description: "", reusesFolder: false }, 1);
  });
  cards.setManager(3, true, 1);
  const clock = { now: 10 };
  const path = join(folder, "team", "team.db");
  const board = createBoard(cards, () => clock.now);
  const create = (project = 1, epic: number | null = null, caller = user) => board.create(caller, { project, title: "Example", details: "", doneWhen: "", priority: null, cardKind: null, bot: null, ideaOf: null, epic });
  const epic = (request: EpicRequest, caller = user, project = 1) => board.changeEpic(caller, project, request);
  const put = (number: number, to: number | null, caller = user, project = 1) => board.putInEpic(caller, { project, number }, to);
  const read = (number: number) => cards.card({ project: 1, number }) ?? assert.fail(`no card ${number}`);
  const ask = (number: number, request: CardRequest) => assert.equal(board.change(user, { project: 1, number }, read(number).version, request).kind, "changed");
  const counts = () => cards.epics(1).map(({ name, cardCount, doneCount }) => [name, cardCount, doneCount]);
  const history = (number: number) => cards.history({ project: 1, number }).map(({ field, previous, value }) => [field, previous, value]);
  const saved = () => [boardPage.revision(), ...tables.map((table) => rowsIn(path, `select * from ${table}`))];
  const writesNothing = (action: () => { readonly kind: string; readonly problem?: string }) => {
    const before = saved();
    const answer = action();
    assert.deepEqual(saved(), before);
    return answer.problem ?? answer.kind;
  };
  return { path, cards, boardPage, board, clock, create, epic, put, read, ask, counts, history, writesNothing };
}

test("two cards in an epic show it, and the epic counts the ones in Done, without the removed ones", async (context) => {
  const { create, epic, put, read, ask, counts } = await place(context);
  [1, 2, 3].forEach(() => create());
  epic({ kind: "create", name: "Invoices" });
  epic({ kind: "create", name: "Accounts" });
  assert.deepEqual([put(1, 1).kind, put(2, 1, manager).kind, put(3, 1).kind], ["changed", "changed", "changed"]);
  assert.deepEqual([read(1).epic, read(2).epic, counts()], [1, 1, [["Accounts", 0, 0], ["Invoices", 3, 0]]]);
  ask(3, { kind: "move", place: "done", before: null });
  assert.deepEqual(counts()[1], ["Invoices", 3, 1]);
  ask(3, { kind: "remove" });
  ask(1, { kind: "move", place: "done", before: null });
  assert.deepEqual(counts()[1], ["Invoices", 2, 1]);
  ask(2, { kind: "move", place: "done", before: null });
  assert.deepEqual(counts()[1], ["Invoices", 2, 2]);
  put(2, 2);
  assert.deepEqual(counts(), [["Accounts", 1, 1], ["Invoices", 1, 1]]);
});

test("the epic of a card changes without its version, and the approval stays", async (context) => {
  const { board, create, epic, put, read } = await place(context);
  create();
  epic({ kind: "create", name: "Invoices" });
  board.change(user, { project: 1, number: 1 }, 1, { kind: "approve" });
  const before = read(1);
  put(1, 1);
  assert.deepEqual(read(1), { ...before, epic: 1 });
  epic({ kind: "remove", epic: 1 });
  assert.deepEqual(read(1), before);
  assert.deepEqual(before.approval?.changedSince, []);
});

test("only the user and a bot that manages the board change an epic", async (context) => {
  const { create, epic, put, writesNothing } = await place(context);
  create(1, null, maple);
  epic({ kind: "create", name: "Invoices" });
  const requests: readonly EpicRequest[] = [{ kind: "create", name: "Other" }, { kind: "rename", epic: 1, name: "Other" }, { kind: "remove", epic: 1 }];
  assert.deepEqual(requests.map((request) => writesNothing(() => epic(request, maple))), ["onlyManager", "onlyManager", "onlyManager"]);
  assert.deepEqual([writesNothing(() => put(1, 1, maple)), writesNothing(() => create(1, 1, biscuit)), writesNothing(() => epic(requests[0] ?? assert.fail(), pebble))], ["onlyManager", "onlyManager", "callerNotFound"]);
  assert.deepEqual([epic({ kind: "create", name: "Accounts" }, manager), epic({ kind: "rename", epic: 1, name: "Bills" }, manager), put(1, 1, manager), epic({ kind: "remove", epic: 1 }, manager)].map(({ kind }) => kind), ["epicChanged", "epicChanged", "changed", "epicChanged"]);
});

test("a card and an epic of different projects never meet, neither in the database", async (context) => {
  const { path, create, epic, put, writesNothing } = await place(context);
  create();
  create(2);
  epic({ kind: "create", name: "Invoices" });
  assert.deepEqual([writesNothing(() => put(1, 1, user, 2)), writesNothing(() => create(2, 1)), writesNothing(() => epic({ kind: "remove", epic: 1 }, user, 2)), writesNothing(() => put(9, 1))], ["epicNotFound", "epicNotFound", "epicNotFound", "cardNotFound"]);
  assert.throws(() => writeIn(path, "pragma foreign_keys = on; insert into card_epic (card, project, epic) values (2, 2, 1)"), /FOREIGN KEY/);
  assert.equal(epic({ kind: "create", name: "Invoices" }, user, 2).kind, "epicChanged");
});

test("a name is one short line, and unique without a difference of capital letters or spaces", async (context) => {
  const { epic, counts, writesNothing } = await place(context);
  epic({ kind: "create", name: "  \u00c9tude \u00a0 of  invoices " });
  assert.deepEqual(counts(), [["\u00c9tude of invoices", 0, 0]]);
  const names = ["", "  ", "a\nb", "a\n", "a\tb", "a\u001bb", "a\u200bb", "a\u202eb", "x".repeat(61), "e\u0301TUDE OF INVOICES"];
  assert.deepEqual(names.map((name) => writesNothing(() => epic({ kind: "create", name }))), ["empty", "empty", "invisibleCharacter", "invisibleCharacter", "invisibleCharacter", "invisibleCharacter", "invisibleCharacter", "invisibleCharacter", "tooLong", "epicNameTaken"]);
  assert.deepEqual([epic({ kind: "create", name: "😀".repeat(60) }).kind, epic({ kind: "create", name: "👩‍💻" }).kind], ["epicChanged", "epicChanged"]);
});

test("a rename follows the same rules, may change only the capital letters, and leaves the cards and their history alone", async (context) => {
  const { create, epic, put, read, counts, history, writesNothing } = await place(context);
  create();
  epic({ kind: "create", name: "Invoices" });
  epic({ kind: "create", name: "Accounts" });
  put(1, 1);
  const before = [read(1), history(1)];
  const rename = (name: string, of = 1) => epic({ kind: "rename", epic: of, name });
  assert.deepEqual([" Invoices ", "ACCOUNTS", " ", "x".repeat(61)].map((name) => writesNothing(() => rename(name))), ["epicUnchanged", "epicNameTaken", "empty", "tooLong"]);
  assert.equal(writesNothing(() => rename("New", 9)), "epicNotFound");
  assert.deepEqual([rename("INVOICES").kind, counts()[1]], ["epicChanged", ["INVOICES", 1, 0]]);
  assert.equal(rename("Bills").kind, "epicChanged");
  assert.deepEqual([read(1), history(1)], before);
  assert.equal(epic({ kind: "create", name: "invoices" }).kind, "epicChanged");
});

test("removing an epic takes its cards out, removes none, and writes a line in each history", async (context) => {
  const { path, cards, create, epic, put, counts, ask, writesNothing } = await place(context);
  [1, 2, 3, 4].forEach(() => create());
  epic({ kind: "create", name: "Invoices" });
  epic({ kind: "create", name: "Accounts" });
  [1, 2, 4].forEach((number) => put(number, 1));
  put(3, 2);
  ask(4, { kind: "remove" });
  assert.equal(epic({ kind: "remove", epic: 1 }, manager).kind, "epicChanged");
  assert.deepEqual(cards.cards(1, {}).map(({ number, epic: of }) => [number, of]), [[1, null], [2, null], [3, 2]]);
  assert.deepEqual(rowsIn(path, "select card, author_bot, previous, value from card_epic_change where is_removal = 1"), [[1, 3, "Invoices", null], [2, 3, "Invoices", null], [4, 3, "Invoices", null]]);
  assert.deepEqual([counts(), writesNothing(() => put(1, 1)), writesNothing(() => create(1, 1)), writesNothing(() => epic({ kind: "remove", epic: 1 }))], [[["Accounts", 1, 0]], "epicNotFound", "epicNotFound", "epicNotFound"]);
  assert.equal(epic({ kind: "create", name: "Invoices" }).kind, "epicChanged");
});

test("an epic is removed whole or not at all", async (context) => {
  const { path, create, epic, put, writesNothing } = await place(context);
  create();
  epic({ kind: "create", name: "Invoices" });
  put(1, 1);
  writeIn(path, "create trigger broken before update of removed_ms on epic begin select raise(abort, 'broken'); end");
  writesNothing(() => {
    assert.throws(() => epic({ kind: "remove", epic: 1 }), /broken/);
    return { kind: "thrown" };
  });
});

test("the history joins the epics with the other lines in the order in which they were written, although the clock goes back", async (context) => {
  const { board, cards, clock, create, epic, put, ask, history } = await place(context);
  epic({ kind: "create", name: "Invoices" });
  epic({ kind: "create", name: "Accounts" });
  create(1, 1);
  clock.now = 5;
  ask(1, { kind: "edit", title: "New" });
  put(1, 2);
  clock.now = 3;
  board.comment(user, { project: 1, number: 1 }, "Read");
  clock.now = 2;
  epic({ kind: "rename", epic: 2, name: "Bills" });
  put(1, null);
  put(1, 2, manager);
  epic({ kind: "remove", epic: 2 });
  assert.deepEqual(history(1), [["created", null, null], ["epic", null, "Invoices"], ["title", "Example", "New"], ["epic", "Invoices", "Accounts"], ["comment", null, "Read"], ["epic", "Bills", null], ["epic", null, "Bills"], ["epic_removed", "Bills", null]]);
  const lines = cards.history({ project: 1, number: 1 });
  assert.deepEqual(lines.map(({ source, id }) => `${source}-${id}`), ["change-1", "epic-1", "change-2", "epic-2", "change-3", "epic-3", "epic-4", "epic-5"]);
  assert.deepEqual(lines.filter(({ source }) => source === "epic").map((line) => changeText(line, () => "manager")), ["You put it in the epic Invoices", "You moved it from the epic Invoices to Accounts", "You took it out of the epic Bills", "manager put it in the epic Bills", "You removed the epic Bills, and this card left it"]);
});

test("the lines that exist keep their place in the page, and a line of an epic with the same number has another", () => {
  assert.deepEqual([changeAnchor("change", 12), changeAnchor("epic", 12)], ["card-change-12", "card-epic-12"]);
});

test("the mark of the board changes with each real change of an epic, and with no other", async (context) => {
  const { boardPage, create, epic, put, writesNothing } = await place(context);
  create();
  const marks = [boardPage.revision()];
  const actions = [() => epic({ kind: "create", name: "Invoices" }), () => put(1, 1), () => epic({ kind: "rename", epic: 1, name: "Bills" }), () => put(1, null), () => epic({ kind: "remove", epic: 1 })];
  actions.forEach((action) => {
    action();
    marks.push(boardPage.revision());
  });
  assert.equal(new Set(marks).size, 6);
  assert.equal(writesNothing(() => put(1, null)), "unchanged");
});

test("the cards are filtered by epic, also the ones without any, together with the other filters", async (context) => {
  const { cards, create, epic, put, ask } = await place(context);
  epic({ kind: "create", name: "Invoices" });
  epic({ kind: "create", name: "Accounts" });
  [1, 1, 2, null, null].forEach((of) => create(1, of));
  put(5, 1);
  put(5, null);
  ask(2, { kind: "move", place: "todo", before: null });
  const found = (filter: Parameters<typeof cards.cards>[1]) => cards.cards(1, filter).map(({ number }) => number);
  assert.deepEqual([found({ epic: 1 }), found({ epic: 1, place: "todo" }), found({ epic: 2 }), found({ epic: null }), found({})], [[1, 2], [2], [3], [4, 5], [1, 3, 4, 5, 2]]);
});
