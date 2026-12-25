import assert from "node:assert/strict";
import { once } from "node:events";
import { type IncomingMessage, request as openRequest } from "node:http";
import { join } from "node:path";
import { json } from "node:stream/consumers";
import test, { type TestContext } from "node:test";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import { boardText } from "../server/command/board-words.ts";
import type { Caller } from "../server/core/ports/board.ts";
import { type CardRequest, createBoard } from "../server/core/team/board.ts";
import { createBoardCommand } from "../server/core/team/board-command.ts";
import { createCardWaits, mostWaitedCards } from "../server/core/team/card-waits.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { startServer } from "../server/http/server.ts";
import { waitRoutes } from "../server/http/waits.ts";
import { changeText } from "../web/board/text.ts";
import { rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";

const user: Caller = { kind: "user" };
const maple: Caller = { kind: "bot", bot: 1 };
const move = (place: "todo" | "doing" | "done"): CardRequest => ({ kind: "move", place, before: null });

const key = (number: number) => ({ project: 1, number });

async function teamWithCards(context: TestContext, cards = 4) {
  const root = temporaryFolder(context);
  const folder = join(root, "team");
  const path = join(folder, "team.db");
  const team = await openTeam({ rules: deliveryRules, folder, now: () => 100 });
  context.after(() => team.close().catch(() => undefined));
  ["one", "two"].forEach((name) => team.store.createProject({ name, cardPrefix: name.toUpperCase() }));
  writeIn(path, "insert into bot (project, name, agent, folder, created_ms) values (1, 'maple', 'claude', '/maple', 1); insert into session (bot, opened_ms) values (1, 1)");
  const board = createBoard(team.board, () => 5);
  const add = (project = 1) => board.create(user, { project, title: "Example", details: "", doneWhen: "", priority: null, cardKind: null, bot: project === 1 ? 1 : null, ideaOf: null });
  Array.from({ length: cards }, () => add());
  const changes: string[] = [];
  const waits = createCardWaits({ board: team.board, store: team.waits, onChange: () => changes.push("changed"), now: () => 7 });
  const version = (number: number) => team.board.card(key(number))?.version ?? 0;
  const waitFor = (card: number, other: number) => waits.add(key(card), { version: version(card), card: other }).kind;
  const stopWaiting = (card: number, other: number) => waits.remove(key(card), { version: version(card), card: other }).kind;
  const confirm = (card: number) => waits.confirmDone(key(card), version(card)).kind;
  const ask = (number: number, request: CardRequest, caller = user) => board.change(caller, key(number), version(number), request).kind;
  const listOf = (number: number) => waits.waitsFor(key(number)).map((card) => `${card.number} ${card.state}`);
  const history = (number: number) => team.board.history(key(number)).map((line) => changeText(line, () => "maple"));
  return { team, path, board, waits, changes, version, waitFor, stopWaiting, confirm, ask, listOf, history, add };
}

test("a card waits for others in the order in which they were added, and each change is of the version that the user saw", async (context) => {
  const { waits, waitFor, stopWaiting, listOf, version, changes, history } = await teamWithCards(context);
  assert.deepEqual([waitFor(1, 3), waitFor(1, 2), listOf(1), version(1), changes.length], ["changed", "changed", ["3 missing", "2 missing"], 3, 2]);
  assert.deepEqual(waits.waitsFor(key(1))[0], { number: 3, title: "Example", version: 1, state: "missing", place: "backlog" });
  assert.deepEqual([waits.add(key(1), { version: 2, card: 4 }).kind, waits.remove(key(1), { version: 2, card: 3 }).kind, changes.length], ["stale", "stale", 2]);
  assert.deepEqual([stopWaiting(1, 3), stopWaiting(1, 3), listOf(1)], ["changed", "waitedNotFound", ["2 missing"]]);
  assert.deepEqual([waitFor(1, 3), listOf(1)], ["changed", ["2 missing", "3 missing"]]);
  assert.deepEqual(history(1).slice(1), ["You added ONE-3 to the cards that it waits for", "You added ONE-2 to the cards that it waits for", "You took ONE-3 out of the cards that it waits for", "You added ONE-3 to the cards that it waits for"]);
});

test("a card doesn't wait for itself, twice for the same one, for one that isn't there or for one of another project", async (context) => {
  const { waitFor, ask, add, listOf, waits } = await teamWithCards(context, 3);
  waitFor(1, 2);
  ask(3, { kind: "remove" });
  assert.deepEqual([waitFor(1, 1), waitFor(1, 2), waitFor(1, 3), waitFor(1, 9)], ["itself", "alreadyThere", "waitedNotFound", "waitedNotFound"]);
  Array.from({ length: 4 }, () => add(2));
  assert.deepEqual([waitFor(1, 4), waits.add(key(3), { version: 1, card: 1 }).kind, listOf(1)], ["waitedNotFound", "cardNotFound", ["2 missing"]]);
});

test("a card waits for a limited number of others", async (context) => {
  const { waitFor, stopWaiting } = await teamWithCards(context, mostWaitedCards + 2);
  const answers = Array.from({ length: mostWaitedCards + 1 }, (_, index) => waitFor(1, index + 2));
  assert.deepEqual([new Set(answers.slice(0, -1)), answers.at(-1)], [new Set(["changed"]), "tooMany"]);
  assert.deepEqual([stopWaiting(1, 2), waitFor(1, mostWaitedCards + 2)], ["changed", "changed"]);
});

test("a circle of two or of three cards is refused, also when both pages read before the first write", async (context) => {
  const { waitFor, stopWaiting, waits, version, listOf } = await teamWithCards(context);
  const seen = [version(1), version(2)] as const;
  assert.equal(waits.add(key(1), { version: seen[0], card: 2 }).kind, "changed");
  assert.equal(waits.add(key(2), { version: seen[1], card: 1 }).kind, "circle");
  assert.deepEqual([waitFor(2, 3), waitFor(3, 1), waitFor(3, 4), waitFor(4, 1), listOf(3)], ["changed", "circle", "changed", "circle", ["4 missing"]]);
  assert.deepEqual([stopWaiting(2, 3), waitFor(3, 1)], ["changed", "changed"]);
});

test("two cards that wait for the same one aren't a circle, and neither is a way through a removed card", async (context) => {
  const { waitFor, ask } = await teamWithCards(context);
  assert.deepEqual([waitFor(1, 2), waitFor(1, 3), waitFor(2, 4), waitFor(3, 4)], ["changed", "changed", "changed", "changed"]);
  ask(2, { kind: "remove" });
  ask(3, { kind: "remove" });
  assert.equal(waitFor(4, 1), "changed");
});

test("a removed card stays in the list, and only the user takes it out", async (context) => {
  const { waitFor, stopWaiting, ask, listOf } = await teamWithCards(context);
  waitFor(1, 2);
  ask(2, { kind: "remove" });
  assert.deepEqual([listOf(1), stopWaiting(1, 2), listOf(1)], [["2 removed"], "changed", []]);
});

test("a Done of the user or of a result counts, and the one of a bot waits for the user", async (context) => {
  const { waitFor, ask, listOf, confirm, history, changes, path, waits } = await teamWithCards(context);
  [2, 3, 4].forEach((number) => waitFor(1, number));
  ask(2, move("done"));
  ask(3, move("done"), maple);
  ask(4, move("done"), maple);
  writeIn(path, "update card_change set author = 'app', author_bot = null where card = 4 and field = 'place'");
  assert.deepEqual([listOf(1), waits.waitsFor(key(1))[1]], [["2 done", "3 toConfirm", "4 done"], { number: 3, title: "Example", version: 2, state: "toConfirm", doneBy: 1 }]);
  const before = changes.length;
  assert.deepEqual([confirm(3), listOf(1)[1], changes.length - before, history(3).at(-1)], ["changed", "3 done", 1, "You confirmed that it is done"]);
  assert.deepEqual([confirm(3), confirm(2), rowsIn(path, "select count(*) from done_confirmation").flat()], ["changed", "changed", [1]]);
});

test("a confirmation ends when the card leaves Done, and a new Done by a bot asks for another", async (context) => {
  const { waitFor, ask, listOf, confirm, waits } = await teamWithCards(context);
  waitFor(1, 2);
  assert.equal(confirm(2), "notDone");
  ask(2, move("done"), maple);
  assert.equal(waits.confirmDone(key(2), 1).kind, "stale");
  confirm(2);
  ask(2, move("doing"));
  assert.deepEqual([listOf(1), confirm(2)], [["2 missing"], "notDone"]);
  ask(2, move("done"), maple);
  assert.deepEqual([listOf(1), confirm(2), listOf(1)], [["2 toConfirm"], "changed", ["2 done"]]);
  assert.equal(waits.confirmDone(key(9), 1).kind, "cardNotFound");
});

test("a new place in the column of Done keeps the confirmation", async (context) => {
  const { waitFor, ask, listOf, confirm } = await teamWithCards(context);
  waitFor(1, 2);
  ask(3, move("done"));
  ask(2, move("done"), maple);
  confirm(2);
  assert.deepEqual([ask(2, { kind: "move", place: "done", before: 3 }, maple), listOf(1)], ["changed", ["2 done"]]);
});

test("the lines keep their order in the history, although the clock goes back", async (context) => {
  const { board, waitFor, ask, confirm, history, path } = await teamWithCards(context);
  board.changeEpic(user, 1, { kind: "create", name: "Invoices" });
  ask(1, move("done"), maple);
  waitFor(1, 2);
  confirm(1);
  board.putInEpic(user, key(1), 1);
  waitFor(1, 3);
  assert.deepEqual(history(1).slice(2), ["You added ONE-2 to the cards that it waits for", "You confirmed that it is done", "You put it in the epic Invoices", "You added ONE-3 to the cards that it waits for"]);
  assert.deepEqual(rowsIn(path, "select step from card_wait_change union all select step from done_confirmation union all select step from card_epic_change order by step").flat(), [1, 2, 3, 4]);
});

test("a bot reads the lines in the history, and its command to the board can't write them", async (context) => {
  const { team, board, waitFor, stopWaiting, listOf } = await teamWithCards(context);
  const command = createBoardCommand(team.board, board);
  waitFor(1, 2);
  stopWaiting(1, 2);
  const answer = command(1, { kind: "showCard", card: "1" });
  const text = answer && answer.kind !== "refused" ? boardText(answer) : assert.fail();
  assert.match(text, /user added ONE-2 to the cards that it waits for\n.*user took ONE-2 out of the cards that it waits for$/);
  const asked = { kind: "editCard", card: "1", version: 3, title: "Other", waitsFor: ["2"], card_wait: "2" } as const;
  assert.deepEqual([command(1, asked)?.kind, listOf(1)], ["cardSaved", []]);
});

test("the mark of the board changes with the list and with a confirmation", async (context) => {
  const { team, waitFor, stopWaiting, ask, confirm } = await teamWithCards(context);
  const marks = [() => waitFor(1, 2), () => stopWaiting(1, 2), () => ask(2, move("done"), maple), () => confirm(2)].map((act) => {
    act();
    return team.boardPage.revision();
  });
  assert.equal(new Set(marks).size, 4);
});

test("the database refuses a card that waits for itself or for one of another project", async (context) => {
  const { path, add } = await teamWithCards(context, 2);
  add(2);
  const insert = (waitsFor: string) => () => writeIn(path, `insert into card_wait_change (card, project, waits_for, after_change, step, created_ms) values (1, 1, ${waitsFor}, 1, 1, 1)`);
  assert.throws(insert("1"), /CHECK/);
  assert.throws(insert("3"), /FOREIGN KEY/);
});

test("the routes change the list and confirm a Done only with the token and the origin of the page", async (context) => {
  const { waits, ask, listOf, waitFor } = await teamWithCards(context);
  const token = "right-token";
  const server = await startServer({ port: 0, access: { allowedOrigins: ["http://127.0.0.1:4317"], token }, page: new Map(), routes: waitRoutes(waits), sockets: [], log: () => undefined });
  context.after(() => server.close());
  const page = { Origin: "http://127.0.0.1:4317", Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const send = async (route: string, body: object, headers: Readonly<Record<string, string>> = page) => {
    const sent = openRequest({ host: server.address, port: server.port, path: `/api/board/1/cards/${route}`, method: "POST", headers: { ...headers, Host: "127.0.0.1:4317" } });
    sent.end(JSON.stringify(body));
    const [response] = (await once(sent, "response")) as [IncomingMessage];
    const answer = (await json(response)) as { readonly error?: { readonly code: string }; readonly card?: { readonly version: number } };
    return `${response.statusCode} ${answer.error?.code ?? "ok"}${answer.card ? ` version ${answer.card.version}` : ""}`;
  };
  const { Authorization: _token, ...withoutToken } = page;
  const { Origin: _origin, ...withoutOrigin } = page;
  for (const route of ["1/waits/add", "1/waits/remove", "1/confirm-done"]) {
    assert.match(await send(route, { version: 1, card: 2 }, withoutToken), /^401/);
    assert.match(await send(route, { version: 1, card: 2 }, withoutOrigin), /^403/);
    assert.equal(await send(route, { version: "1", card: 2 }), "400 invalid_body");
  }
  assert.deepEqual([await send("1/waits/add", { version: 1 }), await send("1/waits/remove", { version: 1, card: 0 }), listOf(1)], ["400 invalid_body", "400 invalid_body", []]);
  assert.deepEqual([await send("1/waits/add", { version: 1, card: 2 }), await send("1/waits/add", { version: 1, card: 3 })], ["200 ok version 2", "409 stale version 2"]);
  const refused = [["1/waits/add", { version: 2, card: 1 }, "409 wait_itself"], ["1/waits/add", { version: 2, card: 2 }, "409 wait_already_there"], ["1/waits/add", { version: 2, card: 9 }, "404 wait_card_not_found"], ["2/waits/add", { version: 1, card: 1 }, "409 wait_circle"], ["1/waits/remove", { version: 2, card: 3 }, "404 wait_card_not_found"], ["2/confirm-done", { version: 1 }, "409 card_not_done"], ["9/confirm-done", { version: 1 }, "404 card_not_found"], ["x/waits/add", { version: 1, card: 1 }, "404 card_not_found"]] as const;
  for (const [route, body, expected] of refused) assert.equal(await send(route, body), expected);
  ask(2, move("done"), maple);
  assert.deepEqual([await send("2/confirm-done", { version: 2 }), listOf(1), await send("1/waits/remove", { version: 2, card: 2 }), listOf(1)], ["200 ok version 2", ["2 done"], "200 ok version 3", []]);
  assert.equal(waitFor(2, 1), "changed");
});
