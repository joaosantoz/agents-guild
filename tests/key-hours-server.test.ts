import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { WebSocket } from "ws";
import { labels } from "../server/core/agents/view.ts";
import { run } from "./running.ts";
import { fakeSession, until } from "./sessions.ts";
import { rowsIn, writeIn } from "./team-folders.ts";

async function teamWithBot(context: TestContext) {
  const session = fakeSession(context);
  const folder = `${session.folder}/team`;
  const configuration = { agents: { claude: ["/usr/bin/true"] }, team: { folder } };
  const first = await run(context, session, configuration);
  await until(() => first.states.at(-1)?.terminals === "connected");
  await first.stop("SIGTERM");
  mkdirSync(`${session.folder}/maple`);
  const created = Date.now();
  const path = `${folder}/team.db`;
  writeIn(path, `insert into project (name, card_prefix) values ('garden', 'GARDEN'); insert into bot (project, name, agent, folder, created_ms, is_on) values (1, 'maple', 'claude', '${session.folder}/maple', 1, 1); insert into session (id, bot, opened_ms, address, terminal_created_ms, was_ready) values (1, 1, ${created}, 't1', ${created}, 1)`);
  const team = String(rowsIn(path, "select id from team").flat()[0]);
  const program = `${session.folder}/program`;
  writeFileSync(program, `#!/bin/sh\nif [ "$1" = attach ]; then stty raw -echo; printf ready; exec cat; fi\nexec '${session.folder}/hc' "$@"\n`, { mode: 0o700 });
  const event = (type: string, data: object) => appendFileSync(`${session.folder}/events`, `${JSON.stringify({ type, terminal: "t1", data })}\n`);
  event("created", { address: "t1", state: "live", argv: ["/usr/bin/true"], created_ms: created, cwd: `${session.folder}/maple`, keep: false, labels: { [labels.team]: team, [labels.session]: "1" }, name: "maple", pid: 100, reported: true, status: { state: "idle", app: "claude" }, status_ms: created, title: "", turn: 1 });
  const server = await run(context, session, { ...configuration, hc: program });
  await until(() => server.states.at(-1)?.terminals === "connected");
  return { path, created, server };
}

async function typingIn({ created, server: { origin, token } }: Pick<Awaited<ReturnType<typeof teamWithBot>>, "created" | "server">) {
  const socket = new WebSocket(`${origin.replace("http", "ws")}/api/terminals/t1/${created}`, ["agents-guild", `token.${token}`], { origin });
  const seen = { output: "", beat: 0 };
  socket.on("message", (data, isBinary) => {
    if (isBinary) return void (seen.output += String(data));
    const notice = JSON.parse(String(data));
    if (notice.type === "beat") seen.beat = notice.number;
  });
  await new Promise((resolve) => socket.once("open", resolve));
  socket.send(JSON.stringify({ type: "resize", columns: 80, rows: 24 }));
  await until(() => seen.output.includes("ready"));
  socket.send(JSON.stringify({ type: "ping" }));
  await until(() => seen.beat > 0);
  return { seen, press: (data: string) => socket.send(JSON.stringify({ type: "input", data, beat: seen.beat })) };
}

const hourIn = (path: string) => rowsIn(path, "select used_ms from session where id = 1").flat()[0];

test("a key reaches the terminal and the server goes on while the database refuses its hour, and the log doesn't have the key", async (context) => {
  const team = await teamWithBot(context);
  writeIn(team.path, "create trigger full before update of used_ms on session begin select raise(abort, 'the disk is full'); end");
  const { seen, press } = await typingIn(team);
  press("q");
  await until(() => seen.output.includes("readyq") && team.server.log().includes("The hour of the last key"));
  press("z");
  await until(() => seen.output.includes("readyqz"));
  writeIn(team.path, "drop trigger full");
  press("w");
  await until(() => hourIn(team.path) !== null);
  assert.equal((await fetch(team.server.origin)).status, 200);
  assert.equal(team.server.log().match(/The hour of the last key.*/g)?.join(), "The hour of the last key in a terminal wasn't saved, and the next keys try again: ERR_SQLITE_ERROR");
});

test("a server that stops right after a key saves its hour", async (context) => {
  const team = await teamWithBot(context);
  const { seen, press } = await typingIn(team);
  const before = Date.now();
  press("q");
  await until(() => seen.output.includes("readyq"));
  assert.equal(await team.server.stop("SIGTERM"), 0);
  assert.ok(Number(hourIn(team.path)) >= before);
});
