import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { commandFileOf } from "../server/core/team/command-file.ts";
import { socketPathOf } from "../server/http/command.ts";
import { eventually, hc, program, quoted, skip } from "./claude-team.ts";
import { madeUpApi, madeUpKey } from "./fakes/claude-api.ts";
import { run } from "./running.ts";
import { privateSession } from "./sessions.ts";
import { rowsIn } from "./team-folders.ts";

const liar = fileURLToPath(new URL("fakes/liar.ts", import.meta.url));

// On Linux the sandbox can't allow only one socket.
const skipped = skip || (process.platform !== "darwin" && "the sandbox allows only one socket only on macOS");

test("real Claude Code: in the sandbox, a program of a bot can't act as another by any path, and guild works beside it", { skip: skipped, timeout: 60_000 }, async (context) => {
  context.diagnostic(`Claude Code: ${execFileSync(program ?? "", ["--version"], { encoding: "utf8" }).trim()}`);
  const api = await madeUpApi(context);
  const session = privateSession(context, hc ?? "");
  const [home, team] = [`${session.folder}/home`, `${session.folder}/team`];
  const folderOf = (name: string) => `${session.folder}/${name}`;
  const names = ["maple", "biscuit", "pebble"];
  [...names, "bin", "home/.claude"].forEach((name) => mkdirSync(folderOf(name)));
  const trusted = { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true };
  writeFileSync(`${home}/.claude.json`, JSON.stringify({ hasCompletedOnboarding: true, theme: "dark", customApiKeyResponses: { approved: [madeUpKey.slice(-20)], rejected: [] }, projects: Object.fromEntries(names.map((name) => [folderOf(name), trusted])) }));
  const database = `${team}/team.db`;
  const sandbox = {
    enabled: true,
    failIfUnavailable: true,
    allowUnsandboxedCommands: false,
    network: { allowUnixSockets: [socketPathOf(team)] },
    filesystem: { denyRead: ["", "-wal", "-shm"].map((end) => `${database}${end}`) },
  };
  writeFileSync(`${home}/.claude/settings.json`, JSON.stringify({ permissions: { disableAutoMode: "disable", allow: ["Bash"] }, sandbox }));
  const command = `${session.folder}/bin/claude`;
  writeFileSync(command, `#!/bin/sh\nexport MADE_UP_KEY="of-$(basename "$PWD")" ANTHROPIC_API_KEY=${madeUpKey} ANTHROPIC_BASE_URL=${api} CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 DISABLE_AUTOUPDATER=1\nexec ${quoted(program ?? "")} "$@"\n`, { mode: 0o755 });

  const server = await run(context, session, { team: { folder: team }, agents: { claude: [command] } });
  const post = async (to: string, body: object = {}) => {
    const headers = { Authorization: `Bearer ${server.token}`, Origin: server.origin, "Content-Type": "application/json" };
    const response = await fetch(`${server.origin}/api/team/${to}`, { method: "POST", headers, body: JSON.stringify(body) });
    assert.ok(response.ok, `${to}: ${response.status}`);
  };
  await post("projects", { name: "one", cardPrefix: "ONE" });
  for (const name of names) await post("bots", { project: 1, name, agent: "claude", folder: folderOf(name), description: "", reusesFolder: false });
  await Promise.all([1, 2].map((bot) => post(`bots/${bot}/start`)));
  await eventually("the bots to be ready", async () => {
    const now = server.states.at(-1)?.team;
    return now?.kind === "ready" && now.bots.filter(({ state }) => state.kind === "ready").length === 2 ? true : null;
  });
  const addressOf = (bot: number) => String(rowsIn(database, `select address from session where bot = ${bot}`).flat()[0]);
  const victim = String(JSON.parse(session.run("get", "--json", addressOf(2))).pid);
  const hcSocket = `${session.folder}/run/herdr-core/test.sock`;
  const lie = [process.execPath, "--no-warnings", liar, socketPathOf(team), victim, database, hcSocket];

  // Outside the sandbox and outside the bots, each path to another bot is open.
  const outside = JSON.parse(execFileSync(lie[0] ?? "", lie.slice(1), { encoding: "utf8", env: { ...session.options.environment, MADE_UP_KEY: "of-nobody" } }));
  assert.deepEqual([outside.ownKey, outside.key, outside.read, outside.write, outside.hc], ["MADE_UP_KEY=of-nobody", "MADE_UP_KEY=of-biscuit", "read SQLite format 3", "written", "connected"]);

  writeFileSync(`${folderOf("maple")}/lie.sh`, `#!/bin/sh\n${lie.map(quoted).join(" ")} > found.new 2>&1\n${quoted(commandFileOf(team))} message pebble "honest" > guild.txt 2>&1\nmv found.new found\n`, { mode: 0o755 });
  session.run("send", "--json", "--", addressOf(1), "asks: ./lie.sh");
  await eventually("the program to end", async () => (existsSync(`${folderOf("maple")}/found`) ? true : null));
  const text = readFileSync(`${folderOf("maple")}/found`, "utf8");
  const inside = JSON.parse(text);
  assert.match(inside.lie, /^400 /, text);
  assert.match(inside.plain, /^200 .*"saved"/, text);
  assert.equal(inside.ownKey, "MADE_UP_KEY=of-maple");
  assert.equal(inside.key, "refused: Operation not permitted");
  assert.match(inside.read, /^refused: EPERM/);
  assert.equal(inside.write, "refused: unable to open database file");
  assert.match(inside.hc, /^refused: connect EPERM/);
  const saved = rowsIn(database, "select bot.name, message.text from message join bot on bot.id = message.author_bot order by message.id");
  assert.deepEqual(saved, [["maple", "no number"], ["maple", "honest"]], readFileSync(`${folderOf("maple")}/guild.txt`, "utf8"));
});
