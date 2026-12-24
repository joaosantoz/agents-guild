import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import { pause, privateSession } from "./session.mjs";

const claude = realpathSync(execFileSync("/bin/sh", ["-c", "command -v claude"], { encoding: "utf8" }).trim());
const key = `sk-ant-api03-${"x".repeat(80)}`;
const names = ["ana", "bia"];

async function until(what, check, longest = 25_000) {
  const limit = Date.now() + longest;
  while (!check()) {
    if (Date.now() > limit) throw new Error(`waited too long for: ${what}`);
    await pause(50);
  }
}

const listen = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));

async function madeUpApi(teamCommand) {
  const held = new Set();
  const seen = [];
  const textOf = (content) => (typeof content === "string" ? content : content.map(({ text = "" }) => text).join("\n"));
  const blockFor = ({ messages, tools = [] }) => {
    const { content } = messages.findLast(({ role }) => role === "user");
    const hasResult = Array.isArray(content) && content.some(({ type }) => type === "tool_result");
    const [, to, text] = /ask (ana|bia) (\S+)/.exec(textOf(content)) ?? [];
    if (hasResult || !to || !tools.some(({ name }) => name === "Bash")) return { start: { type: "text", text: "" }, delta: { type: "text_delta", text: "made-up answer" }, reason: "end_turn" };
    const answer = text.startsWith("question") ? `ask ${to === "bia" ? "ana" : "bia"} ${text.replace("question", "reply")}` : text;
    const input = { command: `${teamCommand} message ${to} "${answer}"`, description: "Write to another bot" };
    return { start: { type: "tool_use", id: `toolu_${randomUUID().replaceAll("-", "")}`, name: "Bash", input: {} }, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) }, reason: "tool_use" };
  };
  const server = createServer(async (request, response) => {
    const body = JSON.parse(Buffer.concat(await request.toArray()).toString() || "{}");
    if (!body.messages || request.url.includes("count_tokens")) return response.writeHead(200, { "content-type": "application/json" }).end('{"input_tokens":1}');
    const last = JSON.stringify(body.messages.at(-1));
    seen.push(last);
    const word = [...held].find((each) => last.includes(each));
    while (word && held.has(word) && !response.destroyed) await pause(50);
    const { start, delta, reason } = blockFor(body);
    const message = { id: `msg_${randomUUID()}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
    const events = [["message_start", { message }], ["content_block_start", { index: 0, content_block: start }], ["content_block_delta", { index: 0, delta }], ["content_block_stop", { index: 0 }], ["message_delta", { delta: { stop_reason: reason, stop_sequence: null }, usage: { output_tokens: 1 } }], ["message_stop", {}]];
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.end(events.map(([type, value]) => `event: ${type}\ndata: ${JSON.stringify({ type, ...value })}\n\n`).join(""));
  });
  return { port: await listen(server), held, seen, close: () => (server.close(), server.closeAllConnections()) };
}

async function openWorld(hc) {
  const session = privateSession(hc);
  const { root } = session;
  const api = await madeUpApi(`${root}/team/bin/team`);
  [...names, "bin", "home/.claude"].forEach((name) => mkdirSync(`${root}/${name}`));
  const trusted = { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true };
  writeFileSync(`${root}/home/.claude.json`, JSON.stringify({ hasCompletedOnboarding: true, theme: "dark", customApiKeyResponses: { approved: [key.slice(-20)], rejected: [] }, projects: Object.fromEntries(names.map((name) => [`${root}/${name}`, trusted])) }));
  writeFileSync(`${root}/home/.claude/settings.json`, JSON.stringify({ permissions: { allow: [`Bash(${root}/team/bin/team message:*)`] } }));
  writeFileSync(`${root}/bin/claude`, `#!/bin/sh\nexport ANTHROPIC_API_KEY=${key} ANTHROPIC_BASE_URL=http://127.0.0.1:${api.port} CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 DISABLE_AUTOUPDATER=1\nexec '${claude}' "$@"\n`);
  chmodSync(`${root}/bin/claude`, 0o700);
  const free = createServer();
  const port = await listen(free);
  free.close();
  writeFileSync(`${root}/config.json`, JSON.stringify({ port, hc, agents: { claude: [`${root}/bin/claude`] }, team: { folder: `${root}/team` } }));

  const rows = (sql) => {
    const database = new DatabaseSync(`${root}/team/team.db`, { readOnly: true });
    const found = database.prepare(sql).all();
    database.close();
    return found;
  };
  const stateOf = (text) => rows("select message.text, delivery.state from delivery join message on message.id = delivery.message order by delivery.id").findLast((row) => row.text.includes(text))?.state;
  const lines = (name) => {
    const projects = `${root}/home/.claude/projects`;
    const folder = existsSync(projects) && readdirSync(projects).find((each) => each.endsWith(`-${name}`));
    return folder ? readdirSync(`${projects}/${folder}`).filter((file) => file.endsWith(".jsonl")).flatMap((file) => readFileSync(`${projects}/${folder}/${file}`, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line))) : [];
  };
  const received = (name) => lines(name).filter(({ type, isMeta }) => type === "user" && !isMeta).map(({ message }) => JSON.stringify(message.content));
  return { hc, session, root, api, rows, stateOf, received };
}

async function startServer({ session, root }) {
  const child = spawn(process.execPath, [fileURLToPath(new URL("../../server/main.ts", import.meta.url)), `${root}/config.json`], { env: session.environment, stdio: ["ignore", "pipe", "pipe"] });
  const died = new Promise((resolve) => child.once("exit", resolve));
  let output = "";
  let log = "";
  child.stdout.on("data", (part) => (output += part));
  child.stderr.on("data", (part) => (log += part));
  await until(`the server: ${log}`, () => output.includes("\n") || child.exitCode !== null);
  const [, origin, token] = /^Open (\S+)\/#token=(\S+)/.exec(output) ?? [];
  if (!origin) throw new Error(`the server didn't start: ${log}`);
  const sockets = ["agents-guild", `token.${token}`];
  let state = null;
  new WebSocket(`${origin.replace("http", "ws")}/api/state`, sockets, { origin }).on("message", (data) => (state = JSON.parse(String(data)))).on("error", () => {});
  const post = async (path, body = {}) => {
    const response = await fetch(`${origin}/api/team/${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const text = await response.text();
    if (!response.ok) throw new Error(`${path}: ${response.status} ${text}`);
    return text;
  };
  const queueOf = (bot) => state?.team?.queue?.bots.find((each) => each.bot === bot);
  const openTerminal = async ({ address, terminal_created_ms: created }) => {
    const socket = new WebSocket(`${origin.replace("http", "ws")}/api/terminals/${encodeURIComponent(address)}/${created}`, sockets, { origin });
    let screen = "";
    let beat = 0;
    socket.on("open", () => socket.send(JSON.stringify({ type: "resize", columns: 100, rows: 30 })));
    socket.on("message", (data) => {
      screen += String(data);
      beat = Number(/"type":"beat","number":(\d+)/.exec(String(data))?.[1] ?? beat);
      if (String(data).includes("\u001b[c")) socket.send(JSON.stringify({ type: "input", data: "\u001b[?1;2c", beat: 0 }));
    });
    await until("the screen of the terminal", () => screen.includes("\u001b[2J"));
    const type = async (...keys) => {
      while (keys.length) {
        const last = beat;
        socket.send(JSON.stringify({ type: "ping" }));
        await until("the beat of the terminal", () => beat > last);
        for (const data of keys.splice(0, 20)) {
          socket.send(JSON.stringify({ type: "input", data, beat }));
          await pause(40);
        }
      }
    };
    return { type };
  };
  const write = (to, text) => post("messages", { request: randomUUID(), project: 1, to: [to], text });
  return { child, died, post, write, queueOf, openTerminal, team: () => state?.team, isConnected: () => state?.terminals === "connected", log: () => log };
}

const screenOf = (world, bot) => execFileSync(world.hc, ["read", terminalOf(world, bot).address], { env: world.session.environment, encoding: "utf8" });
const isBoxEmpty = (world, bot) => /^❯\s*$/m.test(screenOf(world, bot).split(/─{20,}/).at(-2) ?? "");
const terminalOf = ({ rows }, bot) => rows(`select address, terminal_created_ms from session where bot = ${bot} and ended_ms is null`)[0];

async function emptyBox(world, server, bot) {
  await until("an empty box on the screen", () => isBoxEmpty(world, bot));
  await until("a held box", () => server.queueOf(bot)?.box);
  await pause(1200);
  const { address, createdAtMilliseconds, seen } = server.queueOf(bot).box;
  await server.post(`bots/${bot}/box-is-empty`, { address, createdAtMilliseconds, seen });
}

function compare({ rows, received }) {
  const deliveries = rows("select delivery.id, delivery.bot, delivery.state, delivery.reason, message.author, message.text from delivery join message on message.id = delivery.message order by delivery.id");
  const marks = rows("select text, delivery, kind from mark");
  const conversations = names.map(received);
  const copiesOf = (id, bot) => marks.filter(({ delivery }) => delivery === id).map(({ text }) => conversations[bot - 1].filter((content) => content.includes(`id=\\"${text}\\"`)).length);
  const known = new Set(marks.map(({ text }) => text));
  const foreign = conversations.flat().flatMap((content) => [...content.matchAll(/<guild[^>]*? id=\\"([^\\"]+)/g)].map(([, mark]) => mark)).filter((mark) => !known.has(mark));
  const table = deliveries.map(({ id, bot, state, reason, author, text }) => ({ id, to: names[bot - 1], author, text: text.slice(0, 40), state, reason, copies: copiesOf(id, bot) }));
  const wrong = table.filter(({ state, copies }) => copies.some((count) => count > 1) || (["finished", "interrupted", "failed", "arrived"].includes(state) && !copies.includes(1)) || (state === "waiting" || state === "unconfirmed"));
  return { table, wrong, foreign };
}

async function attempt(hc, signal) {
  const world = await openWorld(hc);
  const { root, api, stateOf, received } = world;
  const said = [];
  const say = (text) => said.push(`  ${text}`);
  let server = await startServer(world);
  try {
    await until("hc", () => server.isConnected());
    await server.post("projects", { name: "one", cardPrefix: "ONE" });
    for (const name of names) await server.post("bots", { project: 1, name, agent: "claude", folder: `${root}/${name}`, description: "", reusesFolder: false });
    for (const [index] of names.entries()) await server.post(`bots/${index + 1}/start`);
    await until("two bots ready", () => (server.team()?.bots ?? []).filter(({ state }) => state.kind === "ready").length === 2);

    await server.write(1, "please ask bia question-1");
    await until("the reply of bia", () => stateOf("reply-1") === "finished" || stateOf("reply-1") === "failed", 40_000);
    say(`exchange: ${["please ask bia question-1", "ask ana reply-1"].map((text) => `${text}: ${stateOf(text)}`).join(", ")}`);

    api.held.add("slow-1").add("slow-2");
    await server.write(1, "slow-1");
    await server.write(1, "after-1");
    await server.write(2, "slow-2");
    await server.write(2, "after-2");
    await until("two turns in the middle", () => ["slow-1", "slow-2"].every((word) => api.seen.some((text) => text.includes(word))) && stateOf("slow-1") === "arrived" && stateOf("slow-2") === "arrived");
    const second = await server.openTerminal(terminalOf(world, 2));
    await second.type("\u001b");
    await pause(1000);
    const stopping = Date.now();
    server.child.kill(signal);
    await server.died;
    say(`${signal}: the server ended after ${Date.now() - stopping} ms, with slow-1 ${stateOf("slow-1")} and slow-2 ${stateOf("slow-2")}`);
    api.held.clear();
    await pause(2500);
    server = await startServer(world);
    await until("the turn that ended without the server", () => stateOf("after-1") === "finished");
    await until("the stopped turn", () => ["interrupted", "failed"].includes(stateOf("slow-2")));
    await pause(4000);
    say(`after the restart: slow-1 ${stateOf("slow-1")}, after-1 ${stateOf("after-1")}, slow-2 ${stateOf("slow-2")}, after-2 ${stateOf("after-2")} because ${JSON.stringify(server.queueOf(2)?.deliveries[0]?.waitsBecause)}`);
    const stopped = await server.openTerminal(terminalOf(world, 2));
    await stopped.type(...Array.from({ length: 120 }, () => "\u007f"));
    await emptyBox(world, server, 2);
    await until("after-2", () => stateOf("after-2") === "finished");
    say(`after "The box is empty": after-2 ${stateOf("after-2")}`);

    const first = await server.openTerminal(terminalOf(world, 1));
    await first.type(..."/model", "\r");
    await pause(1500);
    const isOpen = /Default \(recommended\)/.test(screenOf(world, 1));
    await server.write(1, "after-the-menu");
    await pause(6000);
    say(`menu ${isOpen ? "open" : "NOT OPEN"}: after-the-menu ${stateOf("after-the-menu")} because ${JSON.stringify(server.queueOf(1)?.deliveries[0]?.waitsBecause)}, copies ${received("ana").filter((text) => text.includes("after-the-menu")).length}`);
    await first.type("\u001b");
    await emptyBox(world, server, 1);
    await until("after-the-menu", () => stateOf("after-the-menu") === "finished");
    say(`menu closed and "The box is empty": after-the-menu ${stateOf("after-the-menu")}`);
  } catch (error) {
    say(`STOPPED: ${error.message}; ${server.log().slice(-600)}`);
    say(JSON.stringify(server.team()?.queue));
    names.forEach((_, index) => say(screenOf(world, index + 1).split("\n").filter((line) => line.trim()).slice(-14).join("\n")));
  }
  const { table, wrong, foreign } = compare(world);
  table.forEach(({ id, to, author, text, state, reason, copies }) => say(`${id} to ${to} from ${author}: "${text}" ${state}${reason ? ` (${reason})` : ""}, copies ${copies.join("+") || 0}`));
  say(wrong.length || foreign.length ? `DIFFERENT: ${JSON.stringify({ wrong, foreign })}` : "the conversations and the database agree: nothing lost, nothing repeated");
  server.child.kill("SIGTERM");
  await server.died;
  api.close();
  world.session.end();
  return [`${signal}:`, ...said].join("\n");
}

const hc = process.argv[2] ?? "hc";
(await Promise.allSettled(["SIGTERM", "SIGKILL"].map((signal) => attempt(hc, signal)))).forEach(({ value, reason }) => console.log(value ?? reason));
process.exit(0);
