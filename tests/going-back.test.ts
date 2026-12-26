import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import { createBoard } from "../server/core/team/board.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { run } from "./running.ts";
import { fakeSession, until } from "./sessions.ts";
import { rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";

const day = "2026-01-31";

function stepsFor(folder: string): string {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const [, section = ""] = /\n## Going back to a copy of the team\n([\s\S]*?)\n## /.exec(readme) ?? [];
  const [, written = ""] = /```sh\n([\s\S]*?)```/.exec(section) ?? [];
  assert.ok(written.includes('"$HOME/guild-trial/team"') && written.includes(`team-${day}.db`));
  return written.replace('"$HOME/guild-trial/team"', () => `'${folder}'`);
}

const goBack = (folder: string) => spawnSync("/bin/sh", ["-c", stepsFor(folder)], { encoding: "utf8", env: { PATH: "/usr/bin:/bin" } });
const dataOf = (path: string) => ["select id, text from message order by id", "select number, title from card order by number", "select id, name from bot order by id"].map((sql) => rowsIn(path, sql));

async function teamWithCopy(folder: string, bots: string) {
  const open = () => openTeam({ rules: deliveryRules, folder, now: () => 9 });
  const team = await open();
  team.store.createProject({ name: "one", cardPrefix: "ONE" });
  mkdirSync(join(bots, "maple"), { recursive: true });
  assert.equal(team.store.createBot({ project: 1, name: "maple", agent: "claude", folder: join(bots, "maple"), description: "", reusesFolder: false }, 1).kind, "created");
  team.sessions.begin(1, "talk", 2);
  assert.equal(createBoard(team.board, () => 3).create({ kind: "user" }, { project: 1, title: "before the copy", details: "", doneWhen: "", priority: null, cardKind: null, bot: null, ideaOf: null }).kind, "created");
  assert.equal(team.queue.saveUserMessage({ project: 1, to: [1], text: "before the copy" }, 4).kind, "saved");
  await team.store.copyDaily(day);
  await team.close();
  return open;
}

test("the steps of the README bring back the cards and the messages of the copy, and keep what was there", async (context) => {
  const place = temporaryFolder(context);
  const folder = join(place, "it is a team");
  const path = join(folder, "team.db");
  const open = await teamWithCopy(folder, place);
  const copied = dataOf(path);
  writeIn(path, "update card set title = 'after the copy'; delete from delivery; delete from message");
  const now = readFileSync(path);
  ["-wal", "-shm"].forEach((ending) => writeFileSync(`${path}${ending}`, ending));
  const copy = readFileSync(join(folder, "copies", `team-${day}.db`));
  const { status, stderr } = goBack(folder);
  assert.deepEqual([status, stderr], [0, ""]);
  const [kept = "", ...others] = readdirSync(folder).filter((name) => name.startsWith("before-going-back-"));
  assert.deepEqual([others, readdirSync(join(folder, kept)).toSorted(), readFileSync(join(folder, kept, "team.db"))], [[], ["team.db", "team.db-shm", "team.db-wal"], now]);
  assert.deepEqual([readFileSync(path), readFileSync(join(folder, "copies", `team-${day}.db`))], [copy, copy]);
  assert.deepEqual([existsSync(`${path}-wal`), existsSync(`${path}-shm`), statSync(path).mode & 0o777], [false, false, 0o600]);
  const team = await open();
  await team.close();
  assert.deepEqual(dataOf(path), copied);
  assert.deepEqual(rowsIn(path, "select state from delivery"), [["cancelled"]]);
});

test("the steps of the README change nothing when the chosen copy isn't there", async (context) => {
  const folder = join(temporaryFolder(context), "team");
  mkdirSync(folder);
  writeFileSync(join(folder, "team.db"), "present");
  assert.notEqual(goBack(folder).status, 0);
  assert.deepEqual([readdirSync(folder), readFileSync(join(folder, "team.db"), "utf8")], [["team.db"], "present"]);
});

test("false hc: after the steps of the README, a bot that was on opens again, the message that waited isn't sent, and the files of the bots are copied", async (context) => {
  const session = fakeSession(context);
  const folder = join(session.folder, "team");
  await teamWithCopy(folder, session.folder);
  assert.equal(goBack(folder).status, 0);
  mkdirSync(join(session.folder, "home"));
  const program = join(session.folder, "claude");
  writeFileSync(program, "#!/bin/sh\nexec sleep 60\n", { mode: 0o700 });
  const server = await run(context, { ...session, options: { ...session.options, environment: { ...session.options.environment, HOME: join(session.folder, "home") } } }, { team: { folder }, agents: { claude: [program] } });
  const team = () => {
    const state = server.states.at(-1)?.team;
    return state?.kind === "ready" ? state : null;
  };
  await until(() => team()?.bots[0]?.address === "t1");
  await until(() => readdirSync(join(folder, "copies")).some((name) => name.startsWith("bots-")));
  assert.deepEqual([team()?.restores[0]?.cancelled, team()?.queue.bots[0]?.waiting ?? 0, team()?.failedCopy], [1, 0, null]);
  assert.doesNotMatch(readFileSync(join(session.folder, "events"), "utf8"), /before the copy/);
  assert.deepEqual(rowsIn(join(folder, "team.db"), "select state, reason from delivery"), [["cancelled", "restored from a copy, may have been sent"]]);
});
