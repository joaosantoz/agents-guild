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

export async function until(what, check, longest = 25_000) {
  const limit = Date.now() + longest;
  while (!check()) {
    if (Date.now() > limit) throw new Error(`waited too long for: ${what}`);
    await pause(50);
  }
}

const listen = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));

async function madeUpApi(teamCommand, answerTo) {
  const held = new Set();
  const seen = [];
  const textOf = (content) => (typeof content === "string" ? content : content.map(({ text = "" }) => text).join("\n"));
  // answerTo gives a text, or the block of a tool, or null for an answer that fails.
  const plain = (text) => ({ start: { type: "text", text: "" }, delta: { type: "text_delta", text }, reason: "end_turn" });
  const blockFor = async ({ messages, tools = [] }) => {
    const { content } = messages.findLast(({ role }) => role === "user");
    const hasResult = Array.isArray(content) && content.some(({ type }) => type === "tool_result");
    if (answerTo && tools.length) {
      const answer = await answerTo(textOf(content), hasResult);
      return typeof answer === "string" ? plain(answer) : answer;
    }
    const [, to, text] = /ask (ant|bay) (\S+)/.exec(textOf(content)) ?? [];
    if (hasResult || !to || !tools.some(({ name }) => name === "Bash")) return plain("made-up answer");
    const answer = text.startsWith("question") ? `ask ${to === "bay" ? "ant" : "bay"} ${text.replace("question", "reply")}` : text;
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
    const block = await blockFor(body);
    if (response.destroyed) return;
    if (!block) return response.writeHead(400, { "content-type": "application/json" }).end('{"type":"error","error":{"type":"invalid_request_error","message":"made-up failure"}}');
    const { start, delta, reason } = block;
    const message = { id: `msg_${randomUUID()}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
    const events = [["message_start", { message }], ["content_block_start", { index: 0, content_block: start }], ["content_block_delta", { index: 0, delta }], ["content_block_stop", { index: 0 }], ["message_delta", { delta: { stop_reason: reason, stop_sequence: null }, usage: { output_tokens: 1 } }], ["message_stop", {}]];
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.end(events.map(([type, value]) => `event: ${type}\ndata: ${JSON.stringify({ type, ...value })}\n\n`).join(""));
  });
  return { port: await listen(server), held, seen, close: () => (server.close(), server.closeAllConnections()) };
}

export async function openWorld(hc, names, answerTo = null, { user, allow = [] } = {}) {
  const session = privateSession(hc);
  const { root } = session;
  const api = await madeUpApi(`${root}/team/bin/guild`, answerTo);
  [...names, "bin", "home/.claude"].forEach((name) => mkdirSync(`${root}/${name}`));
  const trusted = { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true };
  writeFileSync(`${root}/home/.claude.json`, JSON.stringify({ hasCompletedOnboarding: true, theme: "dark", customApiKeyResponses: { approved: [key.slice(-20)], rejected: [] }, projects: Object.fromEntries(names.map((name) => [`${root}/${name}`, trusted])) }));
  writeFileSync(`${root}/home/.claude/settings.json`, JSON.stringify({ permissions: { disableAutoMode: "disable", allow: [`Bash(${root}/team/bin/guild message:*)`, ...allow] } }));
  writeFileSync(`${root}/bin/claude`, `#!/bin/sh\nexport ANTHROPIC_API_KEY=${key} ANTHROPIC_BASE_URL=http://127.0.0.1:${api.port} CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 DISABLE_AUTOUPDATER=1\nexec '${claude}' "$@"\n`);
  chmodSync(`${root}/bin/claude`, 0o700);
  const free = createServer();
  const port = await listen(free);
  free.close();
  writeFileSync(`${root}/config.json`, JSON.stringify({ port, hc, agents: { claude: [`${root}/bin/claude`] }, team: { folder: `${root}/team`, ...(user && { user }) } }));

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
  return { hc, session, root, api, names, rows, stateOf, received };
}

export async function startServer({ session, root }) {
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
  const postTo = async (path, body = {}) => {
    const response = await fetch(`${origin}/api/${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const text = await response.text();
    if (!response.ok) throw new Error(`${path}: ${response.status} ${text}`);
    return text;
  };
  const post = (path, body) => postTo(`team/${path}`, body);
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
  return { child, died, post, postTo, write, queueOf, rooms: () => state?.rooms, openTerminal, team: () => state?.team, isConnected: () => state?.terminals === "connected", log: () => log };
}

export const screenOf = (world, bot) => execFileSync(world.hc, ["read", terminalOf(world, bot).address], { env: world.session.environment, encoding: "utf8" });
const isBoxEmpty = (world, bot) => /^❯\s*$/m.test(screenOf(world, bot).split(/─{20,}/).at(-2) ?? "");
export const terminalOf = ({ rows }, bot) => rows(`select address, terminal_created_ms from session where bot = ${bot} and ended_ms is null`)[0];

export async function emptyBox(world, server, bot) {
  await until("an empty box on the screen", () => isBoxEmpty(world, bot));
  await until("a held box", () => server.queueOf(bot)?.box);
  await pause(1200);
  const { address, createdAtMilliseconds, seen } = server.queueOf(bot).box;
  await server.post(`bots/${bot}/box-is-empty`, { address, createdAtMilliseconds, seen });
}
