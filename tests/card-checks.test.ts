import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, renameSync, symlinkSync } from "node:fs";
import { type IncomingMessage, request as openRequest } from "node:http";
import { join } from "node:path";
import { json } from "node:stream/consumers";
import test, { type TestContext } from "node:test";
import type { CheckAnswer } from "../contract/checks.ts";
import type { ErrorAnswer } from "../contract/requests.ts";
import { createCheckRunner } from "../server/adapters/checks/runner.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import { boardText } from "../server/command/board-words.ts";
import type { Caller } from "../server/core/ports/board.ts";
import { type CardRequest, createBoard } from "../server/core/team/board.ts";
import { createBoardCommand } from "../server/core/team/board-command.ts";
import { type CheckProposal, createCardChecks, longestCheck, problemWithCheck } from "../server/core/team/card-checks.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { checkRoutes } from "../server/http/checks.ts";
import { startServer } from "../server/http/server.ts";
import { changeText } from "../web/board/text.ts";
import { rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";
import { accessOf } from "./access-of.ts";

const user: Caller = { kind: "user" };
const maple: Caller = { kind: "bot", bot: 1 };
const manager: Caller = { kind: "bot", bot: 2 };
const key = { project: 1, number: 1 };
const letter = (code: number) => String.fromCodePoint(code);
const toDone: CardRequest = { kind: "move", place: "done", before: null };

async function place(context: TestContext) {
  const root = createCheckRunner({ environment: {} }).identityOf(temporaryFolder(context))?.replace(/^\d+ /, "") ?? assert.fail();
  const at = join(root, "team");
  const path = join(at, "team.db");
  const open = async (folder = at) => {
    const team = await openTeam({ rules: deliveryRules, folder, now: () => 100 });
    context.after(() => team.close().catch(() => undefined));
    return team;
  };
  const changes: string[] = [];
  const checksOf = (team: Awaited<ReturnType<typeof open>>, teamFolder = at) =>
    createCardChecks({ board: team.board, store: team.checks, botsOf: team.store.bots, runner: createCheckRunner({ environment: { PATH: "/usr/bin:/bin" } }), teamFolder, onChange: () => changes.push("changed"), now: () => 7 });
  const team = await open();
  team.store.createProject({ name: "one", cardPrefix: "ONE" });
  ["maple", "biscuit"].forEach((name) => {
    mkdirSync(join(root, name));
    team.store.createBot({ project: 1, name, agent: "claude", folder: join(root, name), description: "", reusesFolder: false }, 1);
  });
  team.board.setManager(2, true, 1);
  writeIn(path, "insert into session (bot, opened_ms) values (1, 1)");
  const board = createBoard(team.board, () => 5);
  board.create(user, { project: 1, title: "Example", details: "", doneWhen: "", priority: null, cardKind: null, bot: 1, ideaOf: null });
  const checks = checksOf(team);
  const folder = join(root, "maple");
  const identity = () => createCheckRunner({ environment: {} }).identityOf(folder) ?? "";
  const save = (changed: Partial<CheckProposal> = {}, of = checks) => of.save(key, { command: "npm test && npm run lint", folderIdentity: identity(), seen: null, isTeamDataConfirmed: false, allowsWorktree: false, ...changed });
  const ask = (request: CardRequest, caller = user) => board.change(caller, key, team.board.card(key)?.version ?? 0, request);
  const history = () => team.board.history(key).map((line) => changeText(line, () => "maple"));
  const rows = () => rowsIn(path, "select id, command, folder from card_check order by id");
  return { root, at, path, folder, open, team, board, checks, checksOf, identity, save, ask, history, rows, changes };
}

test("the user sees the folder before saving, and the Check has the command exactly as it was written", async (context) => {
  const { checks, identity, save, folder, rows, changes, history, team } = await place(context);
  assert.deepEqual(checks.open(key), { check: null, place: { kind: "folder", folder, identity: identity(), touchesTeamData: false, isRepository: false, path: "/usr/bin:/bin" } });
  assert.equal(save(), "saved");
  assert.deepEqual(checks.open(key)?.check, { id: 1, command: "npm test && npm run lint", folder, allowsWorktree: false, createdAtMilliseconds: 7, state: "ready" });
  assert.deepEqual([rows(), changes, history().at(-1), team.board.card(key)?.version], [[[1, "npm test && npm run lint", folder]], ["changed"], "You saved the Check: npm test && npm run lint", 1]);
});

test("a new command is a new row, and only over the one that the user saw", async (context) => {
  const { team, checks, save, ask, folder, rows, changes, history } = await place(context);
  save();
  assert.deepEqual([save({ command: "b" }), save({ command: "b", seen: 9 }), checks.remove(key, 9)], ["checkChanged", "checkChanged", "checkChanged"]);
  assert.deepEqual([rows().length, changes.length], [1, 1]);
  assert.deepEqual([save({ command: "b", seen: 1 }), checks.remove(key, 1), checks.remove(key, 2), checks.remove(key, 2)], ["saved", "checkChanged", "saved", "checkChanged"]);
  assert.deepEqual([checks.open(key)?.check, rows()], [null, [[1, "npm test && npm run lint", folder], [2, "b", folder], [3, null, null]]]);
  assert.deepEqual(history().slice(1), ["You saved the Check: npm test && npm run lint", "You saved the Check: b", "You removed the Check"]);
  assert.deepEqual(team.board.history(key).slice(1).map(({ previous, value }) => [previous, value]), [[null, "npm test && npm run lint"], ["npm test && npm run lint", "b"], ["b", null]]);
  assert.equal(save(), "saved");
  ask({ kind: "remove" });
  assert.deepEqual([checks.remove(key, 4), checks.open(key), rows().length], ["cardNotFound", null, 4]);
});

test("the database never changes a saved Check", async (context) => {
  const { save, path } = await place(context);
  save();
  assert.throws(() => writeIn(path, "update card_check set command = 'other'"), /a Check never changes/);
});

test("a command with something that the user can't see is refused, and so is an empty or a long one", () => {
  const refused = [["\n", 0x0a], ["return", 0x0d], ["tab", 0x09], ["null", 0], ["escape", 0x1b], ["C1", 0x9b], ["no width", 0x200b], ["joiner", 0x200d], ["right to left", 0x202e], ["isolate", 0x2066], ["no-break space", 0xa0], ["wide space", 0x3000], ["line separator", 0x2028], ["byte order", 0xfeff], ["empty braille", 0x2800], ["Hangul filler", 0x3164], ["half of a pair", 0xd800], ["private", 0xe000], ["tag", 0xe0041], ["empty note", 0x1d159], ["empty Khitan", 0x16fe4], ["Hebrew", 0x5d0], ["Arabic", 0x627], ["Adlam", 0x1e900]] as const;
  for (const [name, code] of refused) assert.equal(problemWithCheck(`npm${letter(code)}test`), "hiddenCharacter", name);
  assert.deepEqual([problemWithCheck(""), problemWithCheck(" "), problemWithCheck(`true${" ".repeat(500)}; other`)], ["empty", "empty", "hiddenCharacter"]);
  assert.deepEqual([problemWithCheck("🌱".repeat(longestCheck)), problemWithCheck("a".repeat(longestCheck + 1))], [null, "tooLong"]);
  assert.equal(problemWithCheck("test \"$HOME\" = 'é' | cat > /dev/null; echo `true` \\"), null);
});

test("nothing is saved without a bot, without its folder, for another folder or for a card that isn't there", async (context) => {
  const { save, checks, folder, identity, root, ask, rows } = await place(context);
  assert.deepEqual([save({ folderIdentity: identity().replace(folder, root) }), save({ command: "a\nb" }), checks.save({ project: 1, number: 9 }, { command: "a", folderIdentity: identity(), seen: null, isTeamDataConfirmed: false, allowsWorktree: false }), checks.open({ project: 2, number: 1 })], ["folderChanged", "hiddenCharacter", "cardNotFound", null]);
  const seen = identity();
  renameSync(folder, join(root, "before"));
  mkdirSync(folder);
  assert.equal(save({ folderIdentity: seen }), "folderChanged");
  renameSync(folder, join(root, "moved"));
  assert.deepEqual([save(), checks.open(key)?.place], ["folderNotFound", { kind: "folderNotFound" }]);
  ask({ kind: "assign", bot: null });
  assert.deepEqual([save(), checks.open(key)?.place, rows()], ["noBot", { kind: "noBot" }, []]);
});

test("a folder with the data of the app, or inside it, needs a confirmation of its own", async (context) => {
  const { team, checksOf, identity, save, folder } = await place(context);
  for (const data of [folder, join(folder, "data"), join(folder, "..")]) {
    const checks = checksOf(team, data);
    const seen = checks.open(key)?.check?.id ?? null;
    assert.deepEqual([checks.open(key)?.place, save({ seen }, checks), save({ seen, isTeamDataConfirmed: true, allowsWorktree: false }, checks)], [{ kind: "folder", folder, identity: identity(), touchesTeamData: true, isRepository: false, path: "/usr/bin:/bin" }, "teamDataNotConfirmed", "saved"], data);
  }
});

test("the data of the app is found through a link to its folder", async (context) => {
  const { team, checksOf, save, folder, root } = await place(context);
  symlinkSync(folder, join(root, "link"));
  assert.equal(save({}, checksOf(team, join(root, "link"))), "teamDataNotConfirmed");
});

test("a Check whose folder isn't the one of its bot anymore isn't ready, and is confirmed again", async (context) => {
  const { checks, save, folder, root, ask } = await place(context);
  const state = () => checks.open(key)?.check?.state;
  save();
  ask({ kind: "assign", bot: 2 });
  assert.equal(state(), "folderChanged");
  ask({ kind: "assign", bot: 1 });
  assert.equal(state(), "ready");
  renameSync(folder, join(root, "moved"));
  assert.equal(state(), "folderChanged");
  mkdirSync(folder);
  assert.equal(state(), "folderChanged");
  assert.deepEqual([save({ seen: 1 }), state()], ["saved", "ready"]);
});

test("a restored copy and a moved folder of the team ask for the Check again", async (context) => {
  const { team, open, checksOf, save, path, at, root } = await place(context);
  save();
  await team.close();
  const same = await open();
  assert.equal(checksOf(same).open(key)?.check?.state, "ready");
  await same.close();
  writeIn(path, "update team set is_copy = 1");
  const copy = await open();
  const restored = checksOf(copy);
  assert.deepEqual([restored.open(key)?.check?.state, restored.open(key)?.check?.command], ["notConfirmed", "npm test && npm run lint"]);
  assert.deepEqual([save({ seen: 1 }, restored), restored.open(key)?.check?.state], ["saved", "ready"]);
  await copy.close();
  renameSync(at, join(root, "other"));
  assert.equal(checksOf(await open(join(root, "other"))).open(key)?.check?.state, "notConfirmed");
});

test("no bot moves a card with a Check to Done, also with manage the board, and the user can", async (context) => {
  const { save, ask, checks, history, team } = await place(context);
  save();
  assert.deepEqual([ask(toDone, maple).kind, ask(toDone, manager).kind], ["hasCheck", "hasCheck"]);
  assert.deepEqual([ask({ ...toDone, place: "doing" }, maple).kind, ask(toDone).kind], ["changed", "changed"]);
  assert.deepEqual([history().at(-1), team.board.history(key).map(({ reason }) => reason)], ["You moved it from Doing to Done", [null, null, null, "Done without its Check"]]);
  ask({ kind: "move", place: "doing", before: null });
  checks.remove(key, 1);
  assert.deepEqual([ask(toDone, maple).kind, team.board.history(key).at(-1)?.reason], ["changed", null]);
});

test("the Check has its place in the history, although the clock goes back", async (context) => {
  const { board, save, ask, history, path } = await place(context);
  board.changeEpic(user, 1, { kind: "create", name: "Invoices" });
  board.putInEpic(user, key, 1);
  save();
  board.putInEpic(user, key, null);
  save({ command: "b", seen: 1 });
  ask({ kind: "edit", title: "Other" });
  assert.deepEqual(history().slice(1), ["You put it in the epic Invoices", "You saved the Check: npm test && npm run lint", "You took it out of the epic Invoices", "You saved the Check: b", 'You changed the title from "Example" to "Other"']);
  assert.deepEqual(rowsIn(path, "select step from card_epic_change union all select step from card_check order by step").flat(), [1, 2, 3, 4]);
});

test("a bot reads the Check and its folder, and its command to the board can't write one", async (context) => {
  const { team, board, save, folder, rows, checks } = await place(context);
  const command = createBoardCommand(team.board, board);
  const show = () => {
    const answer = command(1, { kind: "showCard", card: "1" });
    return answer && answer.kind !== "refused" ? boardText(answer) : assert.fail();
  };
  assert.ok(!show().includes("Check"));
  save();
  assert.ok(show().includes(`Check 1 of the user, a command that must end with 0:\n  | npm test && npm run lint\nIt looks only at this folder, and not at a worktree:\n  | ${folder}\n`));
  assert.match(show(), /user saved the Check "npm test && npm run lint"$/);
  const texts = { title: "check", details: "rm x", doneWhen: "true" };
  const asked = { kind: "editCard", card: "1", version: 1, ...texts, check: "false", command: "false" } as const;
  assert.equal(command(1, asked)?.kind, "cardSaved");
  assert.deepEqual([rows().length, checks.open(key)?.check?.command], [1, "npm test && npm run lint"]);
  assert.deepEqual(command(1, { kind: "moveCard", card: "1", version: 2, place: "done", before: null }), { kind: "refused", reason: "This card has a Check, so a bot can't move it to Done. Only the user can. Nothing was saved." });
});

test("the mark of the board changes with a Check", async (context) => {
  const { team, save } = await place(context);
  const before = team.boardPage.revision();
  save();
  assert.notEqual(team.boardPage.revision(), before);
});

test("the routes write a Check only with the token and the origin of the page, and never put it in the log", async (context) => {
  const { checks, identity, rows, ask } = await place(context);
  const [origin, token] = ["http://127.0.0.1:4317", "right-token"];
  const log: string[] = [];
  const server = await startServer({ port: 0, access: accessOf(origin, token), page: new Map(), routes: checkRoutes(checks, { runAgain: () => assert.fail(), stopCheck: () => assert.fail() }), sockets: [], log: (entry) => void log.push(JSON.stringify(entry)) });
  context.after(() => server.close());
  const page = { Origin: origin, Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const send = async (end: string, body?: object, headers: Readonly<Record<string, string>> = page, card = "1/cards/1") => {
    const sent = openRequest({ host: server.address, port: server.port, path: `/api/board/${card}/check${end}`, method: body ? "POST" : "GET", headers: { ...headers, Host: "127.0.0.1:4317" } });
    sent.end(body && JSON.stringify(body));
    const [response] = (await once(sent, "response")) as [IncomingMessage];
    const answer = (await json(response)) as Partial<ErrorAnswer> & Partial<CheckAnswer>;
    return { status: response.statusCode, code: answer.error?.code, answer };
  };
  const right = { command: "SECRET=1 true", folderIdentity: identity(), seen: null, isTeamDataConfirmed: false, allowsWorktree: false };
  const { Authorization: _token, ...withoutToken } = page;
  const { Origin: _origin, ...withoutOrigin } = page;
  for (const [headers, status] of [[withoutToken, 401], [{ ...page, Authorization: "Bearer wrong" }, 401], [withoutOrigin, 403], [{ ...page, Origin: "http://example.com" }, 403]] as const) assert.equal((await send("/save", right, headers)).status, status);
  const wrong = [{}, { ...right, command: 1 }, { ...right, folderIdentity: null }, { ...right, seen: "1" }, { ...right, seen: 0 }, { command: "a", folderIdentity: "x", isTeamDataConfirmed: false, allowsWorktree: false }, { ...right, isTeamDataConfirmed: "yes" }];
  for (const body of wrong) assert.equal((await send("/save", body)).code, "invalid_body", JSON.stringify(body));
  const cases = [[{ ...right, command: " " }, "check_refused"], [{ ...right, command: "a\nb" }, "check_refused"], [{ ...right, folderIdentity: "1 /" }, "check_folder_changed"], [{ ...right, seen: 3 }, "check_changed"]] as const;
  for (const [body, code] of cases) assert.equal((await send("/save", body)).code, code);
  assert.deepEqual([rows(), (await send("/save", right, page, "1/cards/9")).code, (await send("", undefined, page, "1/cards/x")).code], [[], "card_not_found", "card_not_found"]);
  const saved = await send("/save", right);
  assert.deepEqual([saved.status, saved.answer.check?.command, saved.answer], [200, right.command, (await send("")).answer]);
  assert.deepEqual([(await send("/remove", {})).code, (await send("/remove", { seen: 2 })).code, (await send("/remove", { seen: 1 })).answer.check], ["invalid_body", "check_changed", null]);
  ask({ kind: "assign", bot: null });
  assert.equal((await send("/save", { ...right, seen: null })).code, "check_without_bot");
  assert.ok(!log.join("").includes("SECRET"));
});

test("the user allows a worktree only in the top folder of a repository, and it belongs to that saved Check", async (context) => {
  const { checks, folder, save, history, team, board } = await place(context);
  assert.equal(save({ allowsWorktree: true }), "notARepository");
  mkdirSync(join(folder, ".git"));
  const { place: seen } = checks.open(key) ?? assert.fail();
  assert.ok(seen.kind === "folder" && seen.isRepository);
  assert.equal(save({ allowsWorktree: true }), "saved");
  assert.deepEqual([checks.open(key)?.check?.allowsWorktree, team.board.history(key).at(-1)?.reason], [true, "It may run in a worktree of the bot"]);
  const shown = createBoardCommand(team.board, board)(1, { kind: "showCard", card: "1" });
  assert.match(shown && shown.kind !== "refused" ? boardText(shown) : "", /or at the worktree that you say with --worktree/);
  assert.equal(save({ seen: 1, command: "b" }), "saved");
  assert.deepEqual([checks.open(key)?.check?.allowsWorktree, team.board.check(key)?.id, history().length], [false, 2, 3]);
});
