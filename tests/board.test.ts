import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { Caller, CardLine } from "../server/core/ports/board.ts";
import { type CardProposal, type CardRequest, createBoard } from "../server/core/team/board.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { cleaned } from "../server/core/team/text.ts";
import { rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";

const user: Caller = { kind: "user" };
const botOf = (bot: number): Caller => ({ kind: "bot", bot });
const [ant, bay, cod, dora] = [botOf(1), botOf(2), botOf(3), botOf(4)];
const proposal = (changes: Partial<CardProposal> = {}): CardProposal => ({ project: 1, title: "Example", details: "", doneWhen: "", priority: null, cardKind: null, bot: null, ideaOf: null, ...changes });
const approve = { kind: "approve", reason: "It is clear" } as const;
const unapprove = { kind: "unapprove", reason: "It changed" } as const;
const kindOf = (answer: { readonly kind: string; readonly problem?: string }) => answer.problem ?? answer.kind;

async function place(context: TestContext) {
  const folder = temporaryFolder(context);
  const { store, board: cards, close } = await openTeam({ rules: deliveryRules, folder: join(folder, "team"), now: () => 1 });
  context.after(close);
  ["one", "two"].forEach((name) => store.createProject({ name, cardPrefix: name.toUpperCase() }));
  [["ant", 1], ["bay", 1], ["cod", 1], ["dora", 2]].forEach(([name, project]) => {
    mkdirSync(join(folder, String(name)));
    assert.equal(store.createBot({ project: Number(project), name: String(name), agent: "claude", folder: join(folder, String(name)), description: "", reusesFolder: false }, 1).kind, "created");
  });
  cards.setManager(3, true, 1);
  const clock = { now: 10 };
  const board = createBoard(cards, () => clock.now);
  const create = (caller: Caller = user, changes: Partial<CardProposal> = {}) => {
    const created = board.create(caller, proposal(changes));
    return created.kind === "created" ? created.card : assert.fail(JSON.stringify(created));
  };
  const read = (number: number) => cards.card({ project: 1, number }) ?? assert.fail(`no card ${number}`);
  const ask = (caller: Caller, number: number, request: CardRequest) => board.change(caller, { project: 1, number }, read(number).version, request);
  const kinds = (number: number, request: CardRequest, callers: readonly Caller[]) => callers.map((caller) => ask(caller, number, request).kind);
  const line = (column: CardLine["place"]) => cards.cards(1, { place: column }).map(({ number }) => number);
  const history = (number: number) => cards.history({ project: 1, number }).map(({ author, field, previous, value }) => [author.kind === "bot" ? author.bot : author.kind, field, previous, value]);
  return { path: join(folder, "team", "team.db"), store, cards, board, clock, create, read, ask, kinds, line, history };
}

test("each project has a card 1, and a number is never used again", async (context) => {
  const { cards, board, create, ask, history } = await place(context);
  assert.deepEqual([create().number, create(user, { project: 2 }).number, create().number], [1, 1, 2]);
  assert.equal(ask(user, 2, { kind: "remove" }).kind, "changed");
  assert.deepEqual([cards.card({ project: 1, number: 2 }), history(2), create().number], [null, [], 3]);
  assert.deepEqual(cards.cards(1, {}).map(({ number }) => number), [1, 3]);
  assert.equal(board.create(user, proposal({ project: 9 })).kind, "projectNotFound");
});

test("a new card is at the end of the backlog, without approval, with its author in the history", async (context) => {
  const { create, line, history } = await place(context);
  create();
  const card = create(ant, { title: "Fix it", details: "a\r\nb", doneWhen: "it works", priority: "high", cardKind: "bug", bot: 2 });
  assert.deepEqual(card, { project: 1, number: 2, title: "Fix it", details: "a\nb", doneWhen: "it works", place: "backlog", isFixed: false, priority: "high", kind: "bug", bot: 2, createdBy: 1, ideaOf: 1, epic: null, approval: null, version: 1 });
  assert.deepEqual([line("backlog"), history(2)], [[1, 2], [[1, "created", null, null]]]);
});

test("a change with another version is refused, with the present card", async (context) => {
  const { board, create, history } = await place(context);
  const { version } = create();
  const key = { project: 1, number: 1 };
  const changed = board.change(user, key, version, { kind: "edit", title: "New", priority: "low" });
  assert.deepEqual(changed.kind === "changed" && [changed.card?.title, changed.card?.version], ["New", 2]);
  const requests: readonly CardRequest[] = [{ kind: "edit", title: "Old" }, { kind: "assign", bot: 1 }, { kind: "move", place: "done", before: null }, { kind: "fix", isFixed: true }, approve, unapprove, { kind: "remove" }];
  requests.forEach((request) => {
    const stale = board.change(user, key, version, request);
    assert.deepEqual(stale.kind === "stale" && stale.card.title, "New", request.kind);
  });
  assert.deepEqual(history(1), [["user", "created", null, null], ["user", "title", "Example", "New"], ["user", "priority", null, "low"]]);
});

test("a card approved and edited at the same moment is never approved with a text that nobody read", async (context) => {
  const { board, create, read } = await place(context);
  const { version } = create(ant);
  const key = { project: 1, number: 1 };
  assert.equal(board.change(ant, key, version, { kind: "edit", details: "other" }).kind, "changed");
  assert.equal(board.change(user, key, version, approve).kind, "stale");
  assert.equal(read(1).approval, null);
});

test("a bot changes the cards that it created or has, and a manager changes any", async (context) => {
  const { create, kinds, ask } = await place(context);
  create(ant);
  create(user, { bot: 2 });
  assert.deepEqual(kinds(1, { kind: "edit", title: "x" }, [bay, ant]), ["notYourCard", "changed"]);
  assert.deepEqual(kinds(2, { kind: "edit", title: "x" }, [ant, bay]), ["notYourCard", "changed"]);
  assert.deepEqual(kinds(1, { kind: "move", place: "doing", before: null }, [bay, ant]), ["notYourCard", "changed"]);
  assert.deepEqual(kinds(1, { kind: "assign", bot: 2 }, [bay, ant]), ["notYourCard", "changed"]);
  assert.deepEqual([ask(bay, 1, { kind: "edit", title: "y" }).kind, ask(cod, 1, { kind: "edit", title: "z" }).kind], ["changed", "changed"]);
});

test("the permission is read at each change, and only counts while the bot has it", async (context) => {
  const { cards, create, kinds } = await place(context);
  create();
  assert.deepEqual([cards.managers(1), cards.managers(2)], [[3], []]);
  assert.deepEqual(kinds(1, { kind: "edit", title: "x" }, [cod]), ["changed"]);
  assert.deepEqual([cards.setManager(3, false, 1), cards.setManager(9, true, 1)], ["changed", "notFound"]);
  assert.deepEqual(kinds(1, { kind: "edit", title: "y" }, [cod]), ["notYourCard"]);
});

test("a bot of another project, or removed, changes and creates nothing", async (context) => {
  const { board, store, create, kinds } = await place(context);
  create(bay);
  store.removeBot(2, 5);
  assert.deepEqual(kinds(1, { kind: "edit", title: "x" }, [dora, bay]), ["callerNotFound", "callerNotFound"]);
  assert.deepEqual([dora, bay].flatMap((caller) => [board.create(caller, proposal()).kind, board.comment(caller, { project: 1, number: 1 }, "x").kind]), Array.from({ length: 4 }, () => "callerNotFound"));
  assert.equal(board.change(user, { project: 1, number: 9 }, 1, approve).kind, "cardNotFound");
});

test("the user or a manager approves, and a manager never approves its own idea", async (context) => {
  const { create, kinds, read, history } = await place(context);
  create(ant);
  assert.deepEqual(kinds(1, approve, [ant, cod, cod]), ["onlyManager", "changed", "unchanged"]);
  assert.deepEqual([read(1).approval?.author, read(1).approval?.createdAtMilliseconds], [cod, 10]);
  create(cod);
  assert.deepEqual(kinds(2, approve, [cod, user]), ["ownIdea", "changed"]);
  create(cod, { ideaOf: 1 });
  assert.deepEqual(kinds(3, approve, [cod]), ["changed"]);
  assert.deepEqual([read(3).createdBy, read(3).ideaOf, history(3)], [3, 1, [[3, "created", null, null], [3, "approval", null, "yes"]]]);
});

test("a manager doesn't approve over the user, and only the user takes back an approval of the user", async (context) => {
  const { create, kinds, ask, read } = await place(context);
  create(ant);
  assert.deepEqual(kinds(1, unapprove, [ant, user]), ["onlyManager", "notApproved"]);
  assert.deepEqual(kinds(1, approve, [cod, user, cod]), ["changed", "changed", "approvedByUser"]);
  assert.deepEqual(read(1).approval?.author, user);
  assert.deepEqual(kinds(1, unapprove, [cod, user]), ["onlyUser", "changed"]);
  assert.equal(read(1).approval, null);
  ask(cod, 1, approve);
  assert.deepEqual(kinds(1, unapprove, [cod]), ["changed"]);
});

test("a bot says why it approves or takes back an approval, and the user may leave it out", async (context) => {
  const { cards, create, ask, read } = await place(context);
  create(ant);
  const reasons = () => cards.history({ project: 1, number: 1 }).slice(1).map(({ value, reason }) => [value, reason]);
  const problems = (kind: "approve" | "unapprove") => [undefined, " \n", "a\u001bb", "x".repeat(30_001)].map((reason) => ask(cod, 1, reason === undefined ? { kind } : { kind, reason }));
  const refused = ["empty", "empty", "controlCharacter", "tooLong"].map((problem) => ({ kind: "textRefused", field: "reason", problem }));
  assert.deepEqual([problems("approve"), read(1).approval], [refused, null]);
  assert.equal(ask(cod, 1, { kind: "approve", reason: "It is\r\nclear" }).kind, "changed");
  assert.deepEqual([problems("unapprove"), read(1).approval?.author], [refused, cod]);
  assert.equal(ask(cod, 1, { kind: "unapprove", reason: "It changed" }).kind, "changed");
  assert.deepEqual([ask(user, 1, { kind: "approve", reason: "a\u001bb" }), ask(ant, 1, { kind: "approve" }).kind], [refused[2], "onlyManager"]);
  assert.deepEqual([ask(user, 1, { kind: "approve" }), ask(user, 1, { kind: "unapprove", reason: " " }), ask(user, 1, { kind: "approve", reason: "Go" })].map(({ kind }) => kind), ["changed", "changed", "changed"]);
  assert.deepEqual(reasons(), [["yes", "It is\nclear"], [null, "It changed"], ["yes", null], [null, null], ["yes", "Go"]]);
});

test("an edit keeps the approval, and the card says what changed since the last one", async (context) => {
  const { cards, create, ask, read } = await place(context);
  create(ant, { details: "before" });
  ask(ant, 1, { kind: "edit", title: "Before the approval" });
  ask(user, 1, approve);
  const since = () => read(1).approval?.changedSince.map(({ author, field, previous, value }) => [author, field, previous, value]);
  const flagged = () => cards.cards(1, {}).map(({ approval }) => approval);
  ask(ant, 1, { kind: "edit", priority: "high" });
  assert.deepEqual([since(), flagged()], [[], [{ author: user, hasChangedSince: false }]]);
  ask(ant, 1, { kind: "edit", details: "after", doneWhen: "it works" });
  assert.deepEqual(since(), [[ant, "details", "before", "after"], [ant, "done_when", "", "it works"]]);
  assert.deepEqual(flagged(), [{ author: user, hasChangedSince: true }]);
  assert.equal(ask(user, 1, approve).kind, "changed");
  assert.deepEqual([since(), flagged()], [[], [{ author: user, hasChangedSince: false }]]);
});

test("a card moves inside a column and to another one, and only it gets a new version", async (context) => {
  const { create, ask, line, read, history } = await place(context);
  [1, 2, 3].forEach(() => create());
  assert.equal(ask(user, 3, { kind: "move", place: "backlog", before: 1 }).kind, "changed");
  assert.deepEqual(line("backlog"), [3, 1, 2]);
  assert.equal(ask(user, 3, { kind: "move", place: "backlog", before: null }).kind, "changed");
  assert.equal(ask(user, 3, { kind: "move", place: "backlog", before: null }).kind, "unchanged");
  assert.deepEqual(ask(user, 3, { kind: "move", place: "todo", before: 1 }), { kind: "notInColumn", number: 1 });
  [2, 1].forEach((number) => ask(user, number, { kind: "move", place: "todo", before: null }));
  ask(user, 3, { kind: "move", place: "todo", before: 1 });
  assert.deepEqual([line("backlog"), line("todo"), read(1).version, read(3).version], [[], [2, 3, 1], 2, 4]);
  assert.deepEqual(history(3).slice(1), [["user", "order", "3", "1"], ["user", "order", "1", "3"], ["user", "place", "backlog", "todo"]]);
  assert.deepEqual([create().number, line("backlog")], [4, [4]]);
});

test("a bot neither moves a card that the user fixed, nor puts one above it", async (context) => {
  const { create, ask, kinds, line } = await place(context);
  [1, 2, 3, 4].forEach(() => create(ant));
  assert.deepEqual(kinds(2, { kind: "fix", isFixed: true }, [ant, cod, user, user]), ["onlyUser", "onlyUser", "changed", "unchanged"]);
  [ant, cod].forEach((bot) => assert.equal(ask(bot, 2, { kind: "move", place: "todo", before: null }).kind, "cardFixed"));
  [1, 2].forEach((before) => assert.deepEqual(ask(cod, 4, { kind: "move", place: "backlog", before }), { kind: "overFixedCard", number: 2 }));
  assert.equal(ask(ant, 4, { kind: "move", place: "backlog", before: 3 }).kind, "changed");
  assert.equal(ask(ant, 1, { kind: "move", place: "backlog", before: null }).kind, "changed");
  assert.deepEqual(line("backlog"), [2, 4, 3, 1]);
  ask(ant, 1, { kind: "move", place: "todo", before: null });
  assert.deepEqual(ask(ant, 1, { kind: "move", place: "backlog", before: 2 }), { kind: "overFixedCard", number: 2 });
  assert.equal(ask(user, 1, { kind: "move", place: "backlog", before: 2 }).kind, "changed");
  ask(user, 2, { kind: "fix", isFixed: false });
  assert.equal(ask(ant, 2, { kind: "move", place: "backlog", before: null }).kind, "changed");
});

test("a bot moves a card down to a place that is still above a fixed one", async (context) => {
  const { create, ask, line } = await place(context);
  [1, 2, 3].forEach(() => create(ant));
  ask(user, 3, { kind: "fix", isFixed: true });
  assert.equal(ask(ant, 1, { kind: "move", place: "backlog", before: 3 }).kind, "changed");
  assert.deepEqual(line("backlog"), [2, 1, 3]);
});

test("only the user removes a card", async (context) => {
  const { create, kinds, path } = await place(context);
  create(ant);
  assert.deepEqual(kinds(1, { kind: "remove" }, [ant, cod, user]), ["onlyUser", "onlyUser", "changed"]);
  assert.deepEqual(rowsIn(path, "select removed_ms from card"), [[10]]);
});

test("a card goes to a bot of its project that is there, on or off", async (context) => {
  const { board, store, create, ask, read, path } = await place(context);
  create();
  assert.deepEqual(ask(user, 1, { kind: "assign", bot: 4 }), { kind: "botNotFound", bot: 4 });
  assert.equal(ask(user, 1, { kind: "assign", bot: 1 }).kind, "changed");
  assert.equal(ask(user, 1, { kind: "assign", bot: 1 }).kind, "unchanged");
  writeIn(path, "update bot set removing_ms = 5 where id = 2");
  store.removeBot(3, 5);
  assert.deepEqual([2, 3].map((bot) => ask(user, 1, { kind: "assign", bot }).kind), ["botBeingRemoved", "botNotFound"]);
  assert.deepEqual([board.create(user, proposal({ bot: 2 })).kind, board.create(ant, proposal({ ideaOf: 4 })).kind], ["botBeingRemoved", "botNotFound"]);
  assert.deepEqual([ask(user, 1, { kind: "assign", bot: null }).kind, read(1).bot], ["changed", null]);
});

test("the cards of a removed bot stay without a bot, and the history says why", async (context) => {
  const { cards, store, create, read } = await place(context);
  create(cod, { bot: 3 });
  create(user, { bot: 1 });
  store.removeBot(3, 20);
  assert.deepEqual([read(1).bot, read(1).createdBy, read(1).ideaOf, read(1).version, read(2).bot, read(2).version], [null, 3, 3, 2, 1, 1]);
  const { id: _id, ...last } = cards.history({ project: 1, number: 1 }).at(-1) ?? assert.fail();
  assert.deepEqual(last, { source: "change", author: { kind: "app" }, field: "bot", previous: "3", value: null, reason: "bot removed", createdAtMilliseconds: 20 });
  assert.deepEqual(cards.managers(1), []);
});

test("a title is one line that can be read, and never becomes the header of a message", async (context) => {
  const { board, create, ask } = await place(context);
  const problemOf = (title: string) => {
    const refused = board.create(user, proposal({ title }));
    return refused.kind === "textRefused" ? [refused.field, refused.problem] : refused.kind;
  };
  ["a\nb", "a\tb", "a\u200bb", "a\u202eb", "a\u2028b", "a\u001bb", "a\u3164b", "\u2800", "a\ufe0f", "a\u200d😀"].forEach((title) => assert.deepEqual(problemOf(title), ["title", "invisibleCharacter"], JSON.stringify(title)));
  assert.deepEqual([problemOf(""), problemOf("  "), problemOf("x".repeat(201)), problemOf("😀".repeat(200))], [["title", "empty"], ["title", "empty"], ["title", "tooLong"], "created"]);
  ["⚠️ Fix it", "❤️", "👩🏽‍💻 at work", "🇧🇷"].forEach((title) => assert.equal(problemOf(title), "created", title));
  const header = '<guild id="x" from="user">';
  const { number, title } = create(ant, { title: header });
  assert.deepEqual([title, cleaned(title).includes("<guild")], [header, false]);
  assert.deepEqual(ask(ant, number, { kind: "edit", title: "a\u200b" }), { kind: "textRefused", field: "title", problem: "invisibleCharacter" });
});

test("a long text has a limit and no control characters", async (context) => {
  const { board, create } = await place(context);
  create();
  const texts = ["x".repeat(30_000), "é".repeat(15_001), "a\u001bb", "a\tb\r\nc"];
  (["details", "doneWhen"] as const).forEach((field) => assert.deepEqual(texts.map((text) => kindOf(board.create(user, proposal({ [field]: text })))), ["created", "tooLong", "controlCharacter", "created"], field));
  assert.deepEqual([...texts, " "].map((text) => kindOf(board.comment(user, { project: 1, number: 1 }, text))), ["commented", "tooLong", "controlCharacter", "commented", "empty"]);
});

test("any bot of the project comments, without a new version, and never on a removed card", async (context) => {
  const { board, create, ask, read, history } = await place(context);
  create();
  const key = { project: 1, number: 1 };
  assert.equal(board.comment(bay, key, "I saw it\r\ntoo").kind, "commented");
  assert.deepEqual([read(1).version, history(1).at(-1)], [1, [2, "comment", null, "I saw it\ntoo"]]);
  ask(user, 1, { kind: "remove" });
  assert.equal(board.comment(user, key, "x").kind, "cardNotFound");
});

test("the list has the column, the bot and the approval that were asked for", async (context) => {
  const { cards, create, ask } = await place(context);
  create(user, { bot: 1 });
  create(user, { bot: 2 });
  create();
  ask(user, 3, { kind: "move", place: "todo", before: null });
  ask(user, 2, approve);
  const numbers = (...given: Parameters<typeof cards.cards>) => cards.cards(...given).map(({ number }) => number);
  assert.deepEqual([numbers(1, {}), numbers(1, { place: "todo" }), numbers(1, { bot: 1 }), numbers(1, { isApproved: true }), numbers(1, { isApproved: false }), numbers(2, {})], [[1, 2, 3], [3], [1], [2], [1, 3], []]);
});

test("the database refuses a bot of another project and an approval of another card", async (context) => {
  const { create, ask, path } = await place(context);
  [1, 2].forEach(() => create());
  ask(user, 1, approve);
  ["update card set bot = 4 where id = 1", "update card set idea_of = 4 where id = 1", "update card set approval = (select approval from card where id = 1) where id = 2"].forEach((sql) => assert.throws(() => writeIn(path, sql), /FOREIGN KEY/, sql));
});

test("a change that fails in the middle leaves nothing behind", async (context) => {
  const { create, ask, path, read, history } = await place(context);
  create();
  writeIn(path, "create trigger fails before update of title on card begin select raise(abort, 'disk'); end");
  assert.throws(() => ask(user, 1, { kind: "edit", title: "x" }), /disk/);
  assert.deepEqual([read(1).title, history(1).length], ["Example", 1]);
});
