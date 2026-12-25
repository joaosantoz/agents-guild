import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, rmSync, writeFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { configure, onFreePort, outputWith, root } from "./running.ts";
import { type Session, until } from "./sessions.ts";
import { rowsIn } from "./team-folders.ts";
import { request, serve, skip, states, teamOf } from "./queue-team.ts";

test("real hc: the server stops in the middle of a turn and returns, and no message is lost or repeated", { skip }, async (context) => {
  const { session, folder, server, received, path } = await teamOf(context, ["ant"]);
  await server.post("messages", { request: request(1), project: 1, to: [1], text: "wait here" });
  await server.post("messages", { request: request(2), project: 1, to: [1], text: "second" });
  await until(() => states(path)[0] === "arrived");
  assert.equal(await server.stop("SIGTERM"), 0);
  assert.deepEqual(states(path), ["arrived", "waiting"]);
  writeFileSync(`${folder}/finish`, "");
  await serve(context, session);
  await until(() => states(path).every((state) => state === "finished"));
  assert.deepEqual([received("ant", "wait here"), received("ant", "second")], [1, 1]);
  assert.ok(existsSync(`${folder}/finish`));
});

test("real hc: after a restored copy, the old terminals of three bots have a line in the Inbox and close only one by one, when the user asks", { skip }, async (context) => {
  const { session, folder, server, received, path } = await teamOf(context, ["ant", "bay", "cod"]);
  const copied = `${folder}/team/copies/team-2026-01-01.db`;
  await server.post("bots/3/stop");
  await until(() => server.team()?.bots[2]?.state.kind === "off");
  await server.post("messages", { request: request(1), project: 1, to: [1], text: "wait here" });
  await until(() => states(path)[0] === "arrived");
  await server.stop("SIGTERM");
  const team = await openTeam({ rules: deliveryRules, folder: `${folder}/team`, now: Date.now });
  await team.store.copyDaily("2026-01-01");
  await team.close();
  const later = await serve(context, session);
  await later.post("bots/3/start");
  await until(() => later.team()?.bots[2]?.state.kind === "ready");
  await later.stop("SIGTERM");
  ["team.db-wal", "team.db-shm"].forEach((name) => rmSync(`${folder}/team/${name}`, { force: true }));
  copyFileSync(copied, path);

  const restored = await serve(context, session);
  const lines = () => (restored.states.at(-1)?.inbox?.lines ?? []).filter(({ kind }) => kind === "oldTerminal").map(({ bot }) => bot);
  const old = (bot: number) => restored.team()?.bots[bot - 1]?.oldTerminal ?? assert.fail(`the bot ${bot} has no old terminal`);
  const isLive = (address: string) => session.run("ls", "--json").includes(`"${address}"`) && JSON.parse(session.run("get", "--json", address)).alive !== false;
  await until(() => lines().length === 3 && restored.team()?.bots[0]?.state.kind === "stuck");
  const olds = [1, 2, 3].map(old);
  const [ofAnt, ofBay, ofCod] = olds as [ReturnType<typeof old>, ReturnType<typeof old>, ReturnType<typeof old>];
  const refusal = await restored.post("bots/3/start");
  assert.deepEqual([refusal.status, refusal.body.error.code], [409, "old_terminal"]);
  assert.deepEqual([(await restored.post("bots/1/close-old-terminal", ofBay)).status, (await restored.post("bots/1/close-old-terminal", { ...ofAnt, createdAtMilliseconds: 1 })).status, (await restored.post("bots/1/close-old-terminal", {})).status], [409, 409, 400]);
  assert.ok(olds.every(({ address }) => isLive(address)));

  await until(() => states(path)[0] === "interrupted");
  writeFileSync(`${folder}/finish`, "");
  assert.equal((await restored.post("bots/1/close-old-terminal", ofAnt)).status, 204);
  await until(() => restored.team()?.bots[0]?.state.kind === "ready" && lines().join() === "2,3");
  assert.ok(isLive(ofBay.address) && isLive(ofCod.address));
  assert.equal((await restored.post("bots/3/close-old-terminal", ofCod)).status, 204);
  await until(() => lines().join() === "2" && restored.team()?.bots[2]?.state.kind === "off");
  assert.equal((await restored.post("bots/2/close-old-terminal", ofBay)).status, 204);
  await until(() => restored.team()?.bots[1]?.state.kind === "ready" && lines().length === 0);
  await restored.post("messages", { request: request(2), project: 1, to: [1], text: "after the copy" });
  await until(() => states(path).at(-1) === "finished");
  assert.deepEqual([states(path), rowsIn(path, "select answer from delivery where id = 1")[0], received("ant", "after the copy")], [["interrupted", "finished"], [null], 1]);
  assert.deepEqual(rowsIn(path, "select bot, count(*) from session where ended_ms is null group by bot"), [[1, 1], [2, 1]]);
});

async function runNpm(context: TestContext, session: Session, command: readonly string[], configuration: { readonly port: number; readonly [key: string]: unknown }) {
  const path = configure(session, configuration);
  const npm = spawn("npm", [...command, "--silent", "--", path], { cwd: root, env: session.options.environment, stdio: ["ignore", "pipe", "pipe"], detached: true });
  const group = npm.pid ?? assert.fail("npm didn't start");
  const members = () => execFileSync("ps", ["-A", "-o", "pid=,pgid="], { encoding: "utf8" }).split("\n").map((line) => line.trim().split(/\s+/).map(Number)).filter(([, id]) => id === group).map(([pid = 0]) => pid);
  const end = async () => members().forEach((pid) => process.kill(pid, "SIGKILL"));
  session.servers.push(end);
  context.after(end);
  return { group, members, origin: `http://127.0.0.1:${configuration.port}`, output: await outputWith(npm, "#token=") };
}

for (const [name, command] of [["npm start", ["start"]], ["npm run dev", ["run", "dev"]]] as const) {
  test(`real hc: Ctrl+C sent to the whole group of ${name} lets a send finish, and the message isn't sent again`, { skip }, async (context) => {
    const { session, folder, server, received, path } = await teamOf(context, ["ant"]);
    assert.equal(await server.stop("SIGTERM"), 0);
    const slowHc = `${folder}/slow-hc`;
    writeFileSync(slowHc, `#!/bin/sh\nif [ "$1" != send ]; then exec '${session.options.command}' "$@"; fi\ntouch '${folder}/began'\nsleep 1\n'${session.options.command}' "$@"\ncode=$?\ntouch '${folder}/sent'\nexit $code\n`);
    chmodSync(slowHc, 0o700);
    const { group, members, origin, output } = await onFreePort((port) => runNpm(context, session, command, { hc: slowHc, port, allowedOrigins: [`http://127.0.0.1:${port}`], team: { folder: `${folder}/team` }, agents: { claude: [`${folder}/bin/claude`, folder] } }));
    const headers = { Authorization: `Bearer ${/#token=(\S+)/.exec(output)?.[1]}`, Origin: origin, "Content-Type": "application/json" };
    for (let tries = 0; (await fetch(`${origin}/api/session`, { headers })).status !== 204; tries += 1) {
      assert.ok(tries < 100);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const response = await fetch(`${origin}/api/team/messages`, { method: "POST", headers, body: JSON.stringify({ request: request(1), project: 1, to: [1], text: "in the middle" }) });
    assert.equal(response.status, 201);
    await until(() => existsSync(`${folder}/began`));
    process.kill(-group, "SIGINT");
    await until(() => members().length === 0);
    assert.ok(existsSync(`${folder}/sent`), "the server ended before the send");
    await serve(context, session);
    await until(() => states(path)[0] === "finished", () => String(states(path)));
    assert.deepEqual([states(path), received("ant", "in the middle")], [["finished"], 1]);
  });
}
