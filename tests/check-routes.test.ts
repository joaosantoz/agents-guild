import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import type { CardAnswer } from "../contract/board.ts";
import type { CheckAnswer } from "../contract/checks.ts";
import type { ErrorAnswer } from "../contract/requests.ts";
import { isAlive } from "./processes.ts";
import { run } from "./running.ts";
import { fakeSession, until } from "./sessions.ts";
import { rowsIn, writeIn } from "./team-folders.ts";

// The whole server, with a card of ant that has a Check, and whose bot said that it is done.
async function serverWithCheck(context: TestContext, command: string) {
  const session = fakeSession(context);
  const { folder } = session;
  ["ant", "home"].forEach((name) => mkdirSync(`${folder}/${name}`));
  const options = { ...session.options, environment: { ...session.options.environment, HOME: `${folder}/home` } };
  const start = () => run(context, { ...session, options }, { team: { folder: `${folder}/team` }, agents: { droid: [`${folder}/droid`], claude: ["claude"] } });
  let server = await start();
  const path = `${folder}/team/team.db`;
  const send = async (route: string, body?: object, changes: Readonly<Record<string, string>> = {}) => {
    const headers = { Authorization: `Bearer ${server.token}`, Origin: server.origin, "Content-Type": "application/json", ...changes };
    const response = await fetch(`${server.origin}/api/${route}`, body ? { method: "POST", headers, body: JSON.stringify(body) } : { headers });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : {}) as Partial<ErrorAnswer & CheckAnswer & CardAnswer> };
  };
  const codeOf = async (...words: Parameters<typeof send>) => {
    const { status, body } = await send(...words);
    return body.error ? `${status} ${body.error.code}` : String(status);
  };
  await send("team/projects", { name: "one", cardPrefix: "ONE" });
  await send("team/bots", { project: 1, name: "ant", agent: "claude", folder: `${folder}/ant`, description: "", reusesFolder: false });
  await send("board/1/cards", { id: "a", title: "Example", details: "", doneWhen: "", priority: null, cardKind: null, bot: 1 });
  await send("board/1/cards/1/move", { version: 1, place: "doing", before: null });
  const { place } = (await send("board/1/cards/1/check")).body;
  const folderIdentity = place?.kind === "folder" ? place.identity : assert.fail("no folder");
  assert.equal(await codeOf("board/1/cards/1/check/save", { command, folderIdentity, seen: null, isTeamDataConfirmed: false, allowsWorktree: false }), "200");
  const says = async () => {
    writeIn(path, `insert into session (id, bot, opened_ms, ended_ms) values (90, 1, 1, 1);
      insert into card_run (id, card, project, bot, card_version, started_ms, check_at_start) values (7, 1, 1, 1, 1, 1, 1);
      insert into message (id, project, author, text, created_ms, run, run_part) values (50, 1, 'app', 'go', 1, 7, 'card');
      insert into delivery (message, project, bot, state, ended_ms) values (50, 1, 1, 'cancelled', 1);
      insert into card_result (id, run, session, kind, text, receipt, given_ms, settled_ms, outcome) values (1, 7, 90, 'done', 'Ready', '${"1".repeat(32)}', 1, 1, 'counted');
      insert into check_run (run, card, saved_check, result, created_ms) values (7, 1, 1, 1, 1)`);
    await send("board/1/cards/1/comment", { id: "b", text: "go" });
  };
  const states = () => rowsIn(path, "select state from check_run order by id").flat();
  const work = async () => (await send("board/1/cards/1")).body.work;
  const cardPlace = async () => (await send("board/1/cards/1")).body.card?.place;
  return {
    folder, path, send, codeOf, says, states, cardPlace, work,
    server: () => server,
    stops: () => server.stop("SIGTERM"),
    starts: async () => {
      server = await start();
    },
  };
}

const marksOf = ({ states }: Awaited<ReturnType<typeof run>>) => new Set(states.map((state) => JSON.stringify(state))).size;

test("the whole server runs the command in the folder of the bot, takes the card to Done and tells the open page", async (context) => {
  const { folder, says, states, cardPlace, work, server, path } = await serverWithCheck(context, "pwd > proof && test -n \"$PATH\" && echo ready");
  await until(() => marksOf(server()) > 0);
  const before = marksOf(server());
  await says();
  await until(() => states()[0] === "passed");
  assert.ok(readFileSync(`${folder}/ant/proof`, "utf8").trim().endsWith(`${folder.split("/").at(-1)}/ant`));
  assert.deepEqual([await cardPlace(), rowsIn(path, "select output, left_open, is_process_gone from check_run")], ["done", [["ready", 0, 1]]]);
  await until(() => marksOf(server()) > before);
  const done = await work();
  assert.deepEqual([done?.kind, done?.kind === "donePassed" && done.check.output], ["donePassed", "ready"]);
});

test("the user stops the command and runs it again, and each wrong request has its answer", async (context) => {
  const { folder, codeOf, says, states, path, send, work } = await serverWithCheck(context, "echo $$ > shell; test -e quick || sleep 60");
  const at = "board/1/cards/1/check";
  const version = async () => (await send("board/1/cards/1")).body.card?.version ?? 0;
  assert.deepEqual([await codeOf(`${at}/run`, { version: await version(), check: 1 }), await codeOf(`${at}/stop`, { run: 7 })], ["409 check_not_pending", "409 check_not_running"]);
  await says();
  await until(() => existsSync(`${folder}/ant/shell`) && readFileSync(`${folder}/ant/shell`, "utf8") !== "");
  const checking = await work();
  assert.equal(checking?.kind === "checking" && checking.limitMilliseconds, 600_000);
  const shell = Number(readFileSync(`${folder}/ant/shell`, "utf8"));
  assert.deepEqual([await codeOf(`${at}/stop`, { run: 7 }, { Authorization: "Bearer other" }), await codeOf(`${at}/stop`, { run: "7" }), await codeOf("board/1/cards/9/check/stop", { run: 7 }), isAlive(shell)], ["401 token_refused", "400 invalid_body", "404 card_not_found", true]);
  assert.equal(await codeOf(`${at}/stop`, { run: 7 }), "204");
  await until(() => !isAlive(shell));
  await until(() => rowsIn(path, "select left_open from check_run").flat()[0] === 0);
  assert.deepEqual(states(), ["stopped"]);
  assert.deepEqual([
    await codeOf(`${at}/run`, { version: 1, check: 1 }), await codeOf(`${at}/run`, { version: await version(), check: 5 }), await codeOf(`${at}/run`, { version: await version() }), await codeOf("board/1/cards/9/check/run", { version: 1, check: 1 }),
  ], ["409 stale", "409 check_changed", "400 invalid_body", "404 card_not_found"]);
  writeIn(path, "update team set folder = 'other'");
  assert.equal(await codeOf(`${at}/run`, { version: await version(), check: 1 }), "409 check_not_confirmed");
  writeIn(path, "update team set folder = (select team_folder from card_check)");
  mkdirSync(`${folder}/ant/quick`);
  assert.equal(await codeOf(`${at}/run`, { version: await version(), check: 1 }), "200");
  await until(() => states()[1] === "passed");
});

test("a server that stops ends the command, saves it as cut, and doesn't run it again when it returns", async (context) => {
  const { folder, says, states, cardPlace, stops, starts } = await serverWithCheck(context, "echo $$ >> shell; sleep 60");
  const shells = () => (existsSync(`${folder}/ant/shell`) ? readFileSync(`${folder}/ant/shell`, "utf8").trim().split("\n").filter(Boolean) : []);
  await says();
  await until(() => shells().length === 1);
  await stops();
  assert.deepEqual([isAlive(Number(shells()[0])), states()], [false, ["cut"]]);
  await starts();
  assert.deepEqual([states(), await cardPlace(), shells().length], [["cut"], "doing", 1]);
});
