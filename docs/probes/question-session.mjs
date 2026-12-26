import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer as createApi } from "node:http";
import { createServer } from "node:net";
import { pause, privateSession } from "./session.mjs";

const claude = realpathSync(execFileSync("/bin/sh", ["-c", "command -v claude"], { encoding: "utf8" }).trim());
const key = `sk-ant-api03-${"x".repeat(80)}`;

// The hook sends its input to the server and prints what comes back. If anything fails, it prints nothing and ends well.
const hookSource = `
import { connect } from "node:net";
import { readFileSync } from "node:fs";
const input = readFileSync(0, "utf8");
const socket = connect(process.argv[2]);
let answer = "";
socket.on("error", () => process.exit(0));
socket.on("data", (part) => (answer += part));
socket.on("close", () => process.stdout.write(answer, () => process.exit(answer === "crash" ? 1 : 0)));
socket.write(JSON.stringify({ pid: process.pid, input }) + "\\n");
`;

export async function until(check, longest = 15_000) {
  const limit = Date.now() + longest;
  while (!check() && Date.now() < limit) await pause(20);
  return check();
}

const isAlive = (pid) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

const textOf = (content) => (typeof content === "string" ? content : (content ?? []).map(({ text = "" }) => text).join("\n"));

async function madeUpApi() {
  const api = { calls: [], results: [], repliedAt: 0 };
  const server = createApi(async (request, response) => {
    const body = JSON.parse(Buffer.concat(await request.toArray()).toString() || "{}");
    if (!body.messages || request.url.includes("count_tokens")) return response.writeHead(200, { "content-type": "application/json" }).end('{"input_tokens":1}');
    const last = body.messages.findLast(({ role }) => role === "user").content;
    const results = Array.isArray(last) ? last.filter(({ type }) => type === "tool_result") : [];
    api.results.push(...results.map(({ content, is_error: isError }) => ({ isError: Boolean(isError), text: textOf(content) })));
    const isMine = JSON.stringify(last).includes("ask now");
    const calls = body.tools?.length && results.length === 0 && isMine ? api.calls : [];
    if (calls.length) api.calls = api.later ?? [];
    const blocks = calls.length
      ? calls.map(([name, input]) => [{ type: "tool_use", id: `toolu_${randomUUID().replaceAll("-", "")}`, name, input: {} }, { type: "input_json_delta", partial_json: JSON.stringify(input) }])
      : [[{ type: "text", text: "" }, { type: "text_delta", text: "made-up answer" }]];
    const message = { id: `msg_${randomUUID()}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
    const events = [
      ["message_start", { message }],
      ...blocks.flatMap(([block, delta], index) => [["content_block_start", { index, content_block: block }], ["content_block_delta", { index, delta }], ["content_block_stop", { index }]]),
      ["message_delta", { delta: { stop_reason: calls.length ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } }],
      ["message_stop", {}],
    ];
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.end(events.map(([type, value]) => `event: ${type}\ndata: ${JSON.stringify({ type, ...value })}\n\n`).join(""));
    if (calls.length) api.repliedAt = Date.now();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return Object.assign(api, { url: `http://127.0.0.1:${server.address().port}`, close: () => (server.close(), server.closeAllConnections()) });
}

// What stands for the server of the app: it keeps each request with its own connection, and an answer goes only there.
async function madeUpServer(path) {
  const requests = [];
  const server = createServer((socket) => {
    let text = "";
    socket.on("error", () => undefined);
    socket.on("data", (part) => {
      text += part;
      if (!text.endsWith("\n")) return;
      const { pid, input } = JSON.parse(text);
      requests.push({ ...JSON.parse(input), fields: Object.keys(JSON.parse(input)), at: Date.now(), isAlive: () => isAlive(pid), write: (answer) => socket.end(answer), drop: () => socket.destroy() });
    });
  });
  await new Promise((resolve) => server.listen(path, resolve));
  return { requests, close: () => (requests.forEach(({ drop }) => drop()), server.close()) };
}

export const decision = (value) => JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: value } });
export const answerWith = (request, answers) => decision({ behavior: "allow", updatedInput: { ...request.tool_input, answers } });

export async function openAsker({ hooks = (command) => [{ matcher: "AskUserQuestion", hooks: [{ type: "command", command, timeout: 3600 }] }], permissions = {}, settings: ofUser = {}, options = ["--permission-mode", "default"] } = {}) {
  const session = privateSession("hc");
  const api = await madeUpApi();
  const { root } = session;
  const work = `${root}/work`;
  [work, `${root}/home/.claude`].forEach((folder) => mkdirSync(folder));
  const server = await madeUpServer(`${root}/s`);
  writeFileSync(`${root}/hook.mjs`, hookSource);
  const hook = `exec '${process.execPath}' '${root}/hook.mjs' '${root}/s'`;
  const chosen = hooks?.(hook);
  const settings = chosen ? ["--settings", JSON.stringify({ hooks: { PermissionRequest: chosen } })] : [];
  writeFileSync(`${root}/home/.claude.json`, JSON.stringify({ hasCompletedOnboarding: true, theme: "dark", customApiKeyResponses: { approved: [key.slice(-20)], rejected: [] }, projects: { [work]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } } }));
  writeFileSync(`${root}/home/.claude/settings.json`, JSON.stringify({ permissions, ...ofUser }));
  writeFileSync(`${root}/start.sh`, `#!/bin/sh\nexport ANTHROPIC_API_KEY=${key} ANTHROPIC_BASE_URL=${api.url} CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 DISABLE_AUTOUPDATER=1\nexec '${claude}' "$@"\n`);
  const { address } = session.run("run", "--bg", "--json", "--no-parent", "--cwd", work, "--", "/bin/sh", `${root}/start.sh`, ...settings, ...options);
  const status = () => session.run("get", "--json", address).status ?? {};
  const screen = () => execFileSync("hc", ["read", address], { env: session.environment, encoding: "utf8" }).split("\n").map((line) => line.trimEnd()).filter((line) => line && !/^\s*[─▔]+$/.test(line)).join("\n").replaceAll(root, "ROOT");
  const isIdle = () => ["idle", "done"].includes(status().state);
  const press = async (...keys) => {
    for (const one of keys) {
      session.run("keys", "--json", address, one);
      await pause(300);
    }
  };
  const folder = `${root}/home/.claude/projects/${work.replace(/[^a-zA-Z0-9]/g, "-")}`;
  // What Claude Code saved of each answer, also of one given in the terminal.
  const saved = () => lines().flatMap(({ toolUseResult: result }) => (result?.answers ? [result.answers] : []));
  const isAsking = () => status().state === "blocked";
  const lines = () => (existsSync(folder) ? readdirSync(folder) : []).filter((name) => name.endsWith(".jsonl")).flatMap((name) => readFileSync(`${folder}/${name}`, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)));
  // Opens the calls in the next turn, and waits until hc says that the terminal asks.
  const ask = async (...calls) => {
    await until(isIdle);
    await pause(700);
    const before = server.requests.length;
    api.calls = calls;
    session.run("send", "--json", "--", address, "ask now");
    await until(() => status().state === "blocked");
    const askedAt = Date.now();
    await until(() => server.requests.length > before, chosen ? 1500 : 0);
    // Claude Code can lose a key that comes just after its question.
    await pause(1000);
    return { request: server.requests[before] ?? null, took: askedAt - api.repliedAt };
  };
  const result = async (count = 1) => {
    await until(() => api.results.length >= count, 4000);
    return api.results[count - 1] ?? null;
  };
  const end = () => {
    server.close();
    session.end();
    api.close();
  };
  await until(isIdle);
  await pause(1500);
  return { root, work, api, server, status, isAsking, screen, press, lines, saved, ask, result, end };
}
