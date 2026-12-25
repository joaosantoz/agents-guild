import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import type { BoardListAnswer, CardAnswer } from "../contract/board.ts";
import type { CheckAnswer } from "../contract/checks.ts";
import type { ConversationAnswer } from "../contract/conversation.ts";
import type { QueueView } from "../contract/queue.ts";
import type { RoomMessagesAnswer } from "../contract/rooms.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { configure, freePort, root, run } from "./running.ts";
import { privateSession, realHc, type Session, until } from "./sessions.ts";
import { rowsIn, writeIn } from "./team-folders.ts";
import { WebSocket } from "ws";

const hc = realHc();
const skip = hc === null && "hc isn't installed";
const request = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;

const standIn = `import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
const [, , root, , conversation] = process.argv;
const folder = process.env.HOME + "/.claude/projects/" + process.cwd().replaceAll(/[^a-zA-Z0-9]/g, "-");
mkdirSync(folder, { recursive: true });
let count = 0;
const say = (state) => process.stdout.write("\\u001b]7501;state=" + state + ":app=claude-code\\u001b\\\\");
const write = (type, message) => appendFileSync(folder + "/" + conversation + ".jsonl", JSON.stringify({ type, uuid: type + (count += 1) + process.pid, timestamp: new Date().toISOString(), sessionId: conversation, cwd: process.cwd(), message: { role: type, ...message } }) + "\\n");
process.stdin.setRawMode(true);
let typed = "";
process.stdin.on("data", (keys) => {
  typed += keys;
  if (!/<\\/guild>[^]*\\r$/.test(typed)) return;
  const text = typed.replaceAll(/\\u001b\\[20[01]~/g, "").replaceAll("\\r", "\\n").trim();
  typed = "";
  say("working");
  write("user", { content: text });
  if (text.includes("tell bay")) writeFileSync(root + "/answer", spawnSync(root + "/team/bin/team", ["message", "bay", "from ant"], { encoding: "utf8" }).stdout);
  // It gives the result of a card, but the first message of a "silent" one gets none.
  const result = /^('.*' card result .* done) /m.exec(text);
  if (result && (!text.includes("silent card") || text.includes("without a result"))) {
    const place = text.includes("--worktree") ? " --worktree " + root + "/tree" : "";
    const output = spawnSync("/bin/sh", ["-c", result[1] + ' "It works"' + place], { encoding: "utf8" });
    write("user", { content: [{ type: "tool_result", tool_use_id: "x", content: output.stdout + output.stderr }] });
  }
  if (text.includes("until the question")) {
    appendFileSync(folder + "/" + conversation + ".jsonl", JSON.stringify({ type: "assistant", uuid: "limit" + process.pid, timestamp: new Date().toISOString(), sessionId: conversation, cwd: process.cwd(), isApiErrorMessage: true, apiError: "usage_limit_reached", apiErrorStatus: 429, quotaLimits: { resetsAt: Math.round(Date.now() / 1000) + 30, rateLimitType: "seven_day" }, message: { role: "assistant", content: [{ type: "text", text: "You've hit your limit" }], stop_reason: "stop_sequence" } }) + "\\n");
    const lines = text.includes("permission") ? ["Do you want to proceed?", "", "❯ 1. Yes", "  2. No", "", "enter to confirm · esc to cancel"] : ["What do you want to do?", "", "❯ 1. Stop and wait for limit to reset", "  2. Wait here, then continue automatically at 3:00pm", "", "enter to confirm · esc to cancel"];
    process.stdout.write("\\u001b[2J\\u001b[H" + lines.join("\\r\\n"));
    return setTimeout(() => say("blocked"), 200);
  }
  const other = process.cwd().endsWith("/ant") ? "bay" : "ant";
  if (text.includes("call each other")) spawnSync(root + "/team/bin/team", ["room", "write", "plans", "@" + other + " call each other, " + process.pid + " " + count]);
  if (text.includes("at the limit")) {
    appendFileSync(folder + "/" + conversation + ".jsonl", JSON.stringify({ type: "assistant", uuid: "limit" + process.pid, timestamp: new Date().toISOString(), sessionId: conversation, cwd: process.cwd(), isApiErrorMessage: true, apiError: "usage_limit_reached", apiErrorStatus: 429, quotaLimits: { resetsAt: Math.round(Date.now() / 1000) + 3 * 3600, rateLimitType: "five_hour" }, message: { role: "assistant", content: [{ type: "text", text: "You've hit your limit" }], stop_reason: "stop_sequence" } }) + "\\n");
    return setTimeout(() => say("error"), 200);
  }
  const end = () => {
    if (text.includes("wait here") && !existsSync(root + "/finish")) return setTimeout(end, 50);
    write("assistant", { content: [{ type: "text", text: text.includes("call each other") ? "PASS" : "Done" }], stop_reason: "end_turn" });
    say("done");
  };
  setTimeout(end, 200);
});
say("idle");
`;

async function serve(context: TestContext, session: Session, configuration: object = {}) {
  const { folder } = session;
  const server = await run(context, session, { team: { folder: `${folder}/team` }, agents: { claude: [`${folder}/bin/claude`, folder] }, ...configuration });
  const post = async (path: string, body: object = {}) => {
    const response = await fetch(`${server.origin}/api/team/${path}`, { method: "POST", headers: { Authorization: `Bearer ${server.token}`, Origin: server.origin, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };
  const team = () => {
    const state = server.states.at(-1)?.team;
    return state?.kind === "ready" ? state : null;
  };
  const queue = (): QueueView => team()?.queue ?? { pause: null, bots: [] };
  await until(() => server.states.at(-1)?.terminals === "connected");
  return { ...server, post, team, queue };
}

async function teamOf(context: TestContext, names: readonly string[], prepare: (session: Session) => object = () => ({})) {
  const session = privateSession(context, hc ?? "");
  const configuration = prepare(session);
  const { folder } = session;
  ["bin", ...names].forEach((name) => mkdirSync(`${folder}/${name}`));
  writeFileSync(`${folder}/agent.mjs`, standIn);
  // hc doesn't give its environment to the programs that it opens.
  const { environment } = session.options;
  const clock = ["LATE_CLOCK_FILE", "NODE_OPTIONS"].map((name) => (environment[name] ? `export ${name}='${environment[name]}'\n` : "")).join("");
  writeFileSync(`${folder}/bin/claude`, `#!/bin/sh\n${clock}exec '${process.execPath}' '${folder}/agent.mjs' "$@"\n`);
  chmodSync(`${folder}/bin/claude`, 0o700);
  const server = await serve(context, session, configuration);
  await server.post("projects", { name: "one", cardPrefix: "ONE" });
  for (const name of names) await server.post("bots", { project: 1, name, agent: "claude", folder: `${folder}/${name}`, description: "", reusesFolder: false });
  const turned = await Promise.all(names.map((_, index) => server.post(`bots/${index + 1}/start`)));
  assert.ok(turned.every(({ status }) => status === 202));
  await until(() => (server.team()?.bots ?? []).filter(({ state }) => state.kind === "ready").length === names.length);
  const conversations = `${folder}/home/.claude/projects`;
  const received = (name: string, text: string) => {
    const place = readdirSync(conversations).find((directory) => directory.endsWith(`-${name}`));
    if (!place) return 0;
    return readdirSync(`${conversations}/${place}`).flatMap((file) => readFileSync(`${conversations}/${place}/${file}`, "utf8").split("\n")).filter((line) => line.includes('"type":"user"') && line.includes(text)).length;
  };
  return { session, folder, server, received, path: `${folder}/team/team.db` };
}

const states = (path: string) => rowsIn(path, "select state from delivery order by id").flat();

test("real hc: the user writes to a bot, which writes to another, and each message arrives once", { skip }, async (context) => {
  const { folder, server, received, path } = await teamOf(context, ["ant", "bay"]);
  const message = { request: request(1), project: 1, to: [1], text: "SECRET tell bay" };
  const [first, repeated] = [await server.post("messages", message), await server.post("messages", message)];
  assert.deepEqual([first.status, repeated.status, first.body, repeated.body], [201, 201, { message: 1 }, { message: 1 }]);
  await until(() => states(path).length === 2 && states(path).every((state) => state === "finished"));
  assert.deepEqual([received("ant", "tell bay"), received("bay", "from ant")], [1, 1]);
  assert.match(readFileSync(`${folder}/answer`, "utf8"), /bay: waiting/);
  await until(() => server.queue().bots.length === 0);
  assert.ok(!server.log().includes("SECRET") && !server.log().includes(folder), server.log());
});

test("real hc: a bot at its limit waits also after a restart, and the first that works frees the other", { skip }, async (context) => {
  const { session, server, received, path } = await teamOf(context, ["ant", "bay"]);
  const write = (at: typeof server, number: number, to: number, text: string) => at.post("messages", { request: request(number), project: 1, to: [to], text });
  await write(server, 1, 1, "work at the limit");
  await until(() => server.queue().limits?.[0]?.bots.length === 1);
  const [limit] = server.queue().limits ?? [];
  assert.ok(limit && (limit.untilMilliseconds ?? 0) > Date.now() + 2 * 3_600_000 && !limit.hasEnded, JSON.stringify(limit));
  await write(server, 2, 2, "new work");
  await until(() => server.queue().limits?.[0]?.bots.length === 2);
  assert.equal(await server.stop("SIGTERM"), 0);
  const again = await serve(context, session);
  await until(() => again.queue().limits?.[0]?.bots.length === 2);
  await new Promise((resolve) => setTimeout(resolve, 3000));
  assert.deepEqual([states(path), received("ant", "from="), received("bay", "from=")], [["arrived", "waiting"], 1, 0]);
  assert.equal((await again.post("deliveries/1/try-now")).status, 204);
  await until(() => states(path)[0] === "finished");
  assert.deepEqual([received("ant", "from="), received("ant", "The last turn ended"), received("bay", "from=")], [2, 1, 0]);
  await until(() => again.queue().limits?.[0]?.hasEnded === true);
});

const within = async (milliseconds: number, isTrue: () => boolean) => {
  const limit = Date.now() + milliseconds;
  while (!isTrue()) {
    assert.ok(Date.now() < limit, "waited too long");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};

function withLateClock({ folder, options }: Session): object {
  writeFileSync(`${folder}/clock`, String(Date.now()));
  Object.assign(options.environment, { LATE_CLOCK_FILE: `${folder}/clock`, NODE_OPTIONS: `--import=${root}tests/late-clock.mjs` });
  return {};
}

const askAll = (server: Awaited<ReturnType<typeof serve>>, texts: readonly string[]) => Promise.all(texts.map((text, index) => server.post("messages", { request: request(index + 1), project: 1, to: [index + 1], text })));
const statesOf = (server: Awaited<ReturnType<typeof serve>>) => server.team()?.bots.map(({ state }) => state.kind) ?? [];

test("real hc: after the hour, the question about the limit is closed, and a permission or a question with a key pressed isn't", { skip, timeout: 180_000 }, async (context) => {
  const { server, received, path } = await teamOf(context, ["maple", "biscuit", "pebble"], withLateClock);
  const terminals = () => rowsIn(path, "select bot, address, terminal_created_ms, conversation from session order by id");
  const before = terminals();
  // The three open at the same time, so their sessions can have any order.
  const beforeOf = (bot: number) => (before.find((row) => (row as readonly unknown[])[0] === bot) ?? []) as readonly unknown[];
  await askAll(server, ["work until the question", "work until the question of a permission", "work until the question"]);
  await until(() => statesOf(server).every((state) => state === "asking"));
  const [, address, created] = beforeOf(3);
  const socket = new WebSocket(`${server.origin.replace("http", "ws")}/api/terminals/${String(address)}/${String(created)}`, ["agents-guild", `token.${server.token}`], { origin: server.origin });
  context.after(() => socket.close());
  let screen = "";
  socket.on("open", () => socket.send(JSON.stringify({ type: "resize", columns: 80, rows: 24 })));
  socket.on("message", (data) => void (screen += String(data)));
  await until(() => screen.includes("Stop and wait"), () => `, with the screen ${JSON.stringify(screen)}`);
  socket.send(JSON.stringify({ type: "ping" }));
  await until(() => screen.includes('"type":"beat"'));
  socket.send(JSON.stringify({ type: "input", data: "\u001b[B", beat: 1 }));
  await until(() => rowsIn(path, "select used_ms from session where bot = 3").flat()[0] !== null);
  await within(90_000, () => states(path)[0] === "finished");
  await new Promise((resolve) => setTimeout(resolve, 6000));
  const after = terminals();
  assert.deepEqual(after.slice(0, 3), before);
  assert.deepEqual(after.slice(3).map((row) => [(row as readonly unknown[])[0], (row as readonly unknown[])[3]]), [[1, beforeOf(1)[3]]]);
  assert.deepEqual([states(path), statesOf(server)], [["finished", "arrived", "arrived"], ["ready", "asking", "asking"]]);
  assert.deepEqual([received("maple", "from="), received("maple", "The last turn ended"), received("biscuit", "from="), received("pebble", "from=")], [2, 1, 1, 1]);
  // They ask at the same time, and the Inbox puts the oldest question first.
  const questions = server.states.at(-1)?.inbox?.lines.flatMap((line) => (line.kind === "question" ? [{ bot: line.bot, hasEnded: line.limit?.hasEnded }] : [])) ?? [];
  assert.deepEqual(questions.toSorted((one, other) => one.bot - other.bot), [{ bot: 2, hasEnded: true }, { bot: 3, hasEnded: true }]);
});

test("real hc: a server killed between the saved intention and the close leaves the question open", { skip, timeout: 240_000 }, async (context) => {
  const { session, folder, server, received, path } = await teamOf(context, ["maple"], (given) => {
    withLateClock(given);
    writeFileSync(`${given.folder}/slow-hc`, `#!/bin/sh\nif [ "$1" = kill ] && [ ! -e ${given.folder}/released ]; then\n  : > ${given.folder}/asked\n  while [ ! -e ${given.folder}/released ] && [ -d ${given.folder} ]; do sleep 0.1; done\n  exit 1\nfi\nexec '${hc ?? ""}' "$@"\n`);
    chmodSync(`${given.folder}/slow-hc`, 0o700);
    return { hc: `${given.folder}/slow-hc` };
  });
  await askAll(server, ["work until the question"]);
  await within(90_000, () => existsSync(`${folder}/asked`));
  assert.deepEqual(rowsIn(path, "select state, limit_closing from delivery"), [["arrived", "closing"]]);
  server.child.kill("SIGKILL");
  await until(() => server.child.signalCode !== null);
  writeFileSync(`${folder}/released`, "");
  withLateClock(session);
  const again = await serve(context, session);
  await until(() => rowsIn(path, "select limit_closing from delivery").flat()[0] === "left");
  // The hour passed already, so this is longer than the wait that a new server begins.
  await new Promise((resolve) => setTimeout(resolve, 65_000));
  assert.deepEqual([statesOf(again), states(path), received("maple", "from="), rowsIn(path, "select count(*) from session").flat()], [["asking"], ["arrived"], 1, [1]]);
});

test("real hc: two bots that call each other with the room command stop at the limit, and the room says it", { skip }, async (context) => {
  const { server, path } = await teamOf(context, ["ant", "bay"]);
  const headers = { Authorization: `Bearer ${server.token}`, Origin: server.origin, "Content-Type": "application/json" };
  const at = async (place: string, body?: object) => (await fetch(`${server.origin}/api/${place}`, { headers, ...(body && { method: "POST", body: JSON.stringify(body) }) })).json();
  await at("rooms", { project: 1, name: "plans", members: [1, 2] });
  await at("rooms/1/messages", { id: request(1), text: "@ant call each other", bots: [1] });
  for (const turns of [1, 2, 3]) await until(() => states(path).filter((state) => state === "finished").length === turns);
  await new Promise((resolve) => setTimeout(resolve, 3000));
  assert.deepEqual(states(path), ["finished", "finished", "finished"]);
  const { messages } = (await at("rooms/1/messages")) as RoomMessagesAnswer;
  assert.deepEqual(messages.map(({ author, calls }) => [author.name, calls.map(({ name, kind }) => `${name}: ${kind}`)]), [[null, ["ant: call"]], ["ant", ["bay: call"]], ["bay", ["ant: call"]], ["ant", ["bay: over the limit"]]]);
});

test("real hc: a bot called in a room and in a thread answers each one in its place, also when the server stops in the middle", { skip }, async (context) => {
  const { session, folder, server, received, path } = await teamOf(context, ["ant"]);
  const headers = { Authorization: `Bearer ${server.token}`, Origin: server.origin, "Content-Type": "application/json" };
  const post = async (place: string, body: object) => (await fetch(`${server.origin}/api/${place}`, { method: "POST", headers, body: JSON.stringify(body) })).status;
  await post("rooms", { project: 1, name: "plans", members: [1] });
  assert.equal(await post("rooms/1/messages", { id: request(1), text: "nobody `@ant`", bots: [] }), 200);
  assert.equal(await post("rooms/messages/1/thread/messages", { id: request(2), text: "@ant wait here", bots: [1] }), 200);
  await until(() => states(path)[0] === "arrived");
  assert.equal(await post("rooms/1/messages", { id: request(3), text: "@ant in the room", bots: [1] }), 200);
  assert.equal(await server.stop("SIGTERM"), 0);
  writeFileSync(`${folder}/finish`, "");
  await serve(context, session);
  await until(() => states(path)[0] === "finished");
  await until(() => states(path).length === 2 && states(path)[1] === "finished");
  assert.deepEqual([received("ant", "@ant wait here"), received("ant", "@ant in the room")], [1, 1]);
  assert.deepEqual(rowsIn(path, "select room.first_message, message.text from message join room on room.id = message.room where message.id > 1 order by room.id, message.id"), [[null, "@ant in the room"], [null, "Done"], [1, "@ant wait here"], [1, "Done"]]);
});

test("real hc: a reply to the last answer of a bot arrives with its quote, and the page shows only the reply", { skip }, async (context) => {
  const { server, received, path } = await teamOf(context, ["maple"]);
  const write = (number: number, text: string, quoted?: unknown) => server.post("messages", { request: request(number), project: 1, to: [1], text, quoted });
  const entries = async (): Promise<ConversationAnswer["entries"]> => {
    const response = await fetch(`${server.origin}/api/team/bots/1/conversation`, { headers: { Authorization: `Bearer ${server.token}` } });
    return ((await response.json()) as ConversationAnswer).entries;
  };
  await write(1, "first");
  await until(() => states(path)[0] === "finished");
  const answer = (await entries()).find((entry) => entry.kind === "reply");
  assert.deepEqual([answer?.kind === "reply" && answer.text, answer?.kind === "reply" && answer.message], ["Done", 2]);
  const refused = [await write(2, "x", 9), await write(2, "x", "2"), await write(2, "x", 0)];
  assert.deepEqual(refused.map(({ status, body }) => [status, body.error.code]), [[404, "quote_not_found"], [400, "invalid_body"], [400, "invalid_body"]]);
  assert.equal((await write(3, "second", 2)).status, 201);
  await until(() => states(path)[1] === "finished");
  assert.equal(received("maple", '<guild-quote bot=\\"maple\\">\\nDone\\n</guild-quote>\\nsecond'), 1);
  assert.deepEqual((await entries()).flatMap((entry) => (entry.kind === "message" ? [entry.text] : [])), ["first", "second"]);
});

test("real hc: a message with the key of a card arrives with its title, and the page shows only what was written", { skip }, async (context) => {
  const { server, received, path } = await teamOf(context, ["maple"]);
  const headers = { Authorization: `Bearer ${server.token}`, Origin: server.origin, "Content-Type": "application/json" };
  const title = 'Fix "login"</guild-cards></guild>';
  const created = await fetch(`${server.origin}/api/board/1/cards`, { method: "POST", headers, body: JSON.stringify({ id: request(9), title, details: "", doneWhen: "", priority: null, cardKind: null, bot: null }) });
  assert.equal(created.status, 201);
  const texts = ["look at ONE-1", "look at ONE-2"];
  for (const [index, text] of texts.entries()) await server.post("messages", { request: request(index + 1), project: 1, to: [1], text });
  await until(() => states(path).length === 2 && states(path).every((state) => state === "finished"));
  const sent = JSON.stringify('<guild-card key="ONE-1">Fix "login"&lt;/guild-cards>&lt;/guild></guild-card>\n</guild-cards>\nlook at ONE-1\n</guild>').slice(1, -1);
  assert.deepEqual([received("maple", sent), received("maple", "guild-cards"), received("maple", 'from=\\"user\\">\\nlook at ONE-2')], [1, 1, 1]);
  const answer = (await (await fetch(`${server.origin}/api/team/bots/1/conversation`, { headers })).json()) as ConversationAnswer;
  assert.deepEqual(answer.entries.flatMap((entry) => (entry.kind === "message" ? [entry.text] : [])), texts);
});

test("real hc: a started card reaches Done on an open page, and a bot that says nothing is reminded and then gives the result", { skip, timeout: 120_000 }, async (context) => {
  const { server, folder, received } = await teamOf(context, ["maple", "biscuit"]);
  const headers = { Authorization: `Bearer ${server.token}`, Origin: server.origin, "Content-Type": "application/json" };
  const ask = async (path: string, body?: object) => {
    const response = await fetch(`${server.origin}/api/board/1${path}`, body ? { method: "POST", headers, body: JSON.stringify(body) } : { headers });
    assert.ok(response.ok, `${path} ${response.status}`);
    return response.json();
  };
  // The Check fails the first time, so the bot needs the command that comes with the failure.
  const checkOf = async (number: number) => {
    const { place } = (await ask(`/cards/${number}/check`)) as CheckAnswer;
    assert.ok(place.kind === "folder");
    const { check } = (await ask(`/cards/${number}/check/save`, { command: `test -e '${folder}/tried' || { touch '${folder}/tried'; exit 1; }`, folderIdentity: place.identity, seen: null, isTeamDataConfirmed: true, allowsWorktree: false })) as CheckAnswer;
    return check?.id ?? null;
  };
  const titles = ["loud card", "silent card"];
  for (const [index, title] of titles.entries()) {
    await ask("/cards", { id: request(index + 1), title, details: "", doneWhen: "", priority: null, cardKind: null, bot: index + 1 });
    const check = index === 0 ? await checkOf(1) : null;
    const { card, history } = (await ask(`/cards/${index + 1}`)) as CardAnswer;
    const { source = "change", id = 0 } = history.at(-1) ?? {};
    await ask(`/cards/${index + 1}/start`, { request: request(index + 11), version: card.version, lastLine: { source, id }, check, missing: null });
  }
  // As an open page does, it reads the board again only when the server tells it that the board changed.
  let revision: string | null = null;
  let shown: BoardListAnswer["lines"] = [];
  const timer = setInterval(() => {
    const latest = server.states.at(-1)?.board ?? null;
    if (latest === revision) return;
    revision = latest;
    void ask("?done=20").then((list) => void (shown = (list as BoardListAnswer).lines), () => undefined);
  }, 50);
  context.after(() => clearInterval(timer));
  const lineOf = (number: number) => shown.find((line) => line.number === number);
  await within(20_000, () => lineOf(1)?.place === "done");
  assert.deepEqual(lineOf(1)?.work, { kind: "donePassed", result: "It works" });
  assert.equal(received("maple", "This is failure 1."), 1);
  assert.deepEqual([lineOf(2)?.place, received("biscuit", "without a result")], ["doing", 0]);
  await within(80_000, () => lineOf(2)?.place === "done");
  assert.deepEqual([received("maple", "without a result"), received("biscuit", "without a result")], [0, 1]);
});

test("real hc: a card that waits for another starts once when it is done, also when the server stops between the two", { skip, timeout: 60_000 }, async (context) => {
  const { session, folder, server, received, path } = await teamOf(context, ["ant", "bay"]);
  const askOf = ({ origin, token }: Pick<typeof server, "origin" | "token">) => async (place: string, body?: object) => {
    const headers = { Authorization: `Bearer ${token}`, Origin: origin, "Content-Type": "application/json" };
    const response = await fetch(`${origin}/api/board/1${place}`, body ? { method: "POST", headers, body: JSON.stringify(body) } : { headers });
    assert.ok(response.ok, `${place} ${response.status}`);
    return response.json();
  };
  const ask = askOf(server);
  await ask("/cards", { id: request(1), title: "wait here", details: "", doneWhen: "", priority: null, cardKind: null, bot: 1 });
  await ask("/cards", { id: request(2), title: "second card", details: "", doneWhen: "", priority: null, cardKind: null, bot: 2 });
  await ask("/cards/2/waits/add", { version: 1, card: 1 });
  for (const number of [1, 2]) {
    const { card, history } = (await ask(`/cards/${number}`)) as CardAnswer;
    const { source = "change", id = 0 } = history.at(-1) ?? {};
    await ask(`/cards/${number}/start`, { request: request(number + 10), version: card.version, lastLine: { source, id }, check: null, missing: null });
  }
  // The bot gives its result at the start of the turn, and the command needs the server.
  await until(() => rowsIn(path, "select 1 from card_result").length === 1);
  const { work } = (await ask("/cards/2")) as CardAnswer;
  assert.deepEqual([work?.kind, states(path).length, received("bay", "second card")], ["waitsForCards", 1, 0]);
  assert.equal(await server.stop("SIGTERM"), 0);
  writeFileSync(`${folder}/finish`, "");
  const again = askOf(await serve(context, session));
  const placeOf = async (number: number) => ((await again(`/cards/${number}`)) as CardAnswer).card.place;
  await within(30_000, () => rowsIn(path, "select state from card_run order by id").flat().join() === "done,done");
  assert.deepEqual([await placeOf(1), await placeOf(2), received("ant", "wait here"), received("bay", "second card"), states(path)], ["done", "done", 1, 1, ["finished", "finished"]]);
});

test("real hc: a bot says the worktree of its work, and the Check of the card runs there and not in its folder", { skip, timeout: 60_000 }, async (context) => {
  const { folder, server, path } = await teamOf(context, ["ant"]);
  const git = (...words: readonly string[]) => execFileSync("git", ["-c", "user.name=Example", "-c", "user.email=example@example.com", ...words], { cwd: `${folder}/ant`, env: { PATH: process.env["PATH"], HOME: `${folder}/home` }, stdio: "ignore" });
  git("init");
  git("commit", "--allow-empty", "-m", "example");
  git("worktree", "add", "-b", "side", `${folder}/tree`);
  writeFileSync(`${folder}/tree/proof`, "");
  const ask = async (place: string, body?: object) => {
    const headers = { Authorization: `Bearer ${server.token}`, Origin: server.origin, "Content-Type": "application/json" };
    const response = await fetch(`${server.origin}/api/board/1/cards${place}`, body ? { method: "POST", headers, body: JSON.stringify(body) } : { headers });
    assert.ok(response.ok, `${place} ${response.status}`);
    return response.json();
  };
  await ask("", { id: request(1), title: "first card", details: "", doneWhen: "", priority: null, cardKind: null, bot: 1 });
  const { place } = (await ask("/1/check")) as CheckAnswer;
  await ask("/1/check/save", { command: "test -e proof", folderIdentity: place.kind === "folder" ? place.identity : "", seen: null, isTeamDataConfirmed: false, allowsWorktree: true });
  const { card, history } = (await ask("/1")) as CardAnswer;
  const { source = "change", id = 0 } = history.at(-1) ?? {};
  await ask("/1/start", { request: request(11), version: card.version, lastLine: { source, id }, check: 1, missing: null });
  await within(30_000, () => rowsIn(path, "select state from card_run").flat()[0] === "done");
  const { work, card: ended } = (await ask("/1")) as CardAnswer;
  assert.deepEqual([ended.place, work?.kind === "donePassed" && [work.check.isWorktree, work.check.folder.endsWith("/tree")]], ["done", [true, true]]);
  assert.deepEqual(rowsIn(path, "select state from check_run"), [["passed"]]);
});

test("real hc: the pause, its reason, the cancel and the refusals pass through the routes", { skip }, async (context) => {
  const { server, received, path } = await teamOf(context, ["ant"]);
  const write = (number: number, text: string, changes: object = {}) => server.post("messages", { request: request(number), project: 1, to: [1], text, ...changes });
  assert.equal((await server.post("pause")).status, 204);
  await write(1, "one");
  await write(2, "two");
  await until(() => server.queue().pause?.willGoOut === 2 && server.queue().bots[0]?.deliveries.length === 2);
  assert.deepEqual([server.queue().pause?.because, server.queue().bots[0]?.deliveries.map(({ waitsBecause }) => waitsBecause)], ["user", [{ kind: "paused" }, { kind: "paused" }]]);
  assert.deepEqual([(await server.post("deliveries/2/cancel")).status, (await server.post("deliveries/2/cancel")).status, (await server.post("deliveries/x/cancel")).status], [204, 409, 404]);
  const box = { address: "t1", createdAtMilliseconds: 1, seen: "old" };
  const answers = [await write(1, "other"), await write(3, "a\x1bb"), await write(4, "x", { to: [9] }), await write(5, "x", { request: request(5).toUpperCase().replace("8000", "ABCD") }), await write(6, "x", { to: [] }), await server.post("bots/1/box-is-empty", box), await server.post("bots/1/box-is-empty")];
  assert.deepEqual(answers.map(({ status, body }) => [status, body.error.code]), [[409, "request_reused"], [400, "invalid_text"], [404, "bot_not_found"], [400, "invalid_body"], [400, "invalid_body"], [409, "box_changed"], [400, "invalid_body"]]);
  assert.ok(answers.every(({ body }) => !body.error.message.includes("Nothing was saved")));
  const ways = [await server.post("deliveries/1/send-again"), await server.post("deliveries/1/send-again", { mayArriveTwice: true }), await server.post("deliveries/1/try-now"), await server.post("deliveries/1/give-up"), await server.post("deliveries/x/try-now"), await server.post("bots/1/go-on", { lastFailureAtMilliseconds: 1 }), await server.post("bots/1/go-on"), await server.post("bots/1/release-pair", { other: 2, heldAtMilliseconds: 1 }), await server.post("bots/1/release-pair")];
  assert.deepEqual(ways.map(({ status, body }) => [status, body.error.code]), [[400, "warning_not_shown"], [409, "not_in_doubt"], [409, "not_trying"], [409, "not_trying"], [404, "delivery_not_found"], [409, "bot_changed"], [400, "invalid_body"], [409, "pair_not_held"], [400, "invalid_body"]]);
  assert.deepEqual([received("ant", "one"), states(path)], [0, ["waiting", "cancelled"]]);
  assert.equal((await server.post("go-on")).status, 204);
  await until(() => states(path)[0] === "finished");
  assert.deepEqual([received("ant", "one"), received("ant", "two"), server.queue().pause], [1, 0, null]);
});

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

test("real hc: a box that may have text holds the message until the user says that it is empty", { skip }, async (context) => {
  const { session, server, received, path } = await teamOf(context, ["ant"]);
  await server.stop("SIGTERM");
  writeIn(path, "update session set held = 'typed text'");
  const next = await serve(context, session);
  await next.post("messages", { request: request(1), project: 1, to: [1], text: "one" });
  await until(() => next.queue().bots[0]?.deliveries[0]?.waitsBecause?.kind === "boxMayHaveText");
  const { address, createdAtMilliseconds, seen } = next.queue().bots[0]?.box ?? assert.fail();
  assert.equal(received("ant", "one"), 0);
  assert.equal((await next.post("bots/1/box-is-empty", { address, createdAtMilliseconds, seen })).status, 204);
  await until(() => states(path)[0] === "finished");
  assert.equal(received("ant", "one"), 1);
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

for (const [name, command] of [["npm start", ["start"]], ["npm run dev", ["run", "dev"]]] as const) {
  test(`real hc: Ctrl+C sent to the whole group of ${name} lets a send finish, and the message isn't sent again`, { skip }, async (context) => {
    const { session, folder, server, received, path } = await teamOf(context, ["ant"]);
    assert.equal(await server.stop("SIGTERM"), 0);
    const slowHc = `${folder}/slow-hc`;
    writeFileSync(slowHc, `#!/bin/sh\nif [ "$1" != send ]; then exec '${session.options.command}' "$@"; fi\ntouch '${folder}/began'\nsleep 1\n'${session.options.command}' "$@"\ncode=$?\ntouch '${folder}/sent'\nexit $code\n`);
    chmodSync(slowHc, 0o700);
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const configuration = configure(session, { hc: slowHc, port, allowedOrigins: [origin], team: { folder: `${folder}/team` }, agents: { claude: [`${folder}/bin/claude`, folder] } });
    const npm = spawn("npm", [...command, "--silent", "--", configuration], { cwd: root, env: session.options.environment, stdio: ["ignore", "pipe", "ignore"], detached: true });
    const group = npm.pid ?? assert.fail("npm didn't start");
    const members = () => execFileSync("ps", ["-A", "-o", "pid=,pgid="], { encoding: "utf8" }).split("\n").map((line) => line.trim().split(/\s+/).map(Number)).filter(([, id]) => id === group).map(([pid = 0]) => pid);
    const end = async () => members().forEach((pid) => process.kill(pid, "SIGKILL"));
    session.servers.push(end);
    context.after(end);
    let output = "";
    npm.stdout.on("data", (data) => void (output += data));
    await until(() => output.includes("#token="));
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
