import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { pause, privateSession } from "./session.mjs";

const claude = realpathSync(execFileSync("/bin/sh", ["-c", "command -v claude"], { encoding: "utf8" }).trim());
const key = `sk-ant-api03-${"x".repeat(80)}`;
const errors = { "error 400": [400, "invalid_request_error"], "error 429": [429, "rate_limit_error"] };

export async function until(check, longest) {
  const limit = Date.now() + longest;
  while (!check() && Date.now() < limit) await pause(5);
  return check();
}

function answer(response, model, ending) {
  const message = { id: `msg_${randomUUID()}`, type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
  const events = [
    ["message_start", { message }],
    ["content_block_start", { index: 0, content_block: { type: "text", text: "" } }],
    ["content_block_delta", { index: 0, delta: { type: "text_delta", text: "made-up answer" } }],
    ["content_block_stop", { index: 0 }],
    ["message_delta", { delta: { stop_reason: ending, stop_sequence: null }, usage: { output_tokens: 1 } }],
    ["message_stop", {}],
  ];
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.end(events.map(([type, value]) => `event: ${type}\ndata: ${JSON.stringify({ type, ...value })}\n\n`).join(""));
}

async function madeUpApi() {
  const behavior = { ending: "end_turn", delay: 0 };
  const server = createServer(async (request, response) => {
    const body = JSON.parse(Buffer.concat(await request.toArray()).toString() || "{}");
    const { ending, delay } = behavior;
    if (!body.messages || request.url.includes("count_tokens")) return response.writeHead(200, { "content-type": "application/json" }).end('{"input_tokens":1}');
    await pause(delay);
    if (!errors[ending]) return answer(response, body.model, ending);
    const [status, type] = errors[ending];
    response.writeHead(status, { "content-type": "application/json", "x-should-retry": "false" }).end(JSON.stringify({ type: "error", error: { type, message: "made-up error" } }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { behavior, server, url: `http://127.0.0.1:${server.address().port}` };
}

export async function openAgent() {
  const session = privateSession("hc");
  const api = await madeUpApi();
  const work = `${session.root}/work`;
  mkdirSync(work);
  writeFileSync(`${session.root}/home/.claude.json`, JSON.stringify({ hasCompletedOnboarding: true, theme: "dark", customApiKeyResponses: { approved: [key.slice(-20)], rejected: [] }, projects: { [work]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } } }));
  writeFileSync(`${session.root}/start.sh`, `#!/bin/sh\nexport ANTHROPIC_API_KEY=${key} ANTHROPIC_BASE_URL=${api.url} CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 DISABLE_AUTOUPDATER=1\nexec '${claude}' "$@"\n`);
  const id = randomUUID();
  const { address } = session.run("run", "--bg", "--json", "--no-parent", "--cwd", work, "--", "/bin/sh", `${session.root}/start.sh`, "--session-id", id);
  const status = () => session.run("get", "--json", address).status?.state;
  const folder = `${session.root}/home/.claude/projects/${work.replace(/[^a-zA-Z0-9]/g, "-")}`;
  const conversations = () => (existsSync(folder) ? readdirSync(folder) : []).filter((name) => name.endsWith(".jsonl")).map((name) => ({ isFirst: name === `${id}.jsonl`, text: readFileSync(`${folder}/${name}`, "utf8") }));
  const linesIn = ({ text }) => text.split("\n").slice(0, -1).map((line) => JSON.parse(line));
  const lines = () => conversations().flatMap(linesIn);
  const received = (mark) => lines().filter((line) => line.type === "user" && JSON.stringify(line.message.content).includes(`id=\\"${mark}\\"`)).length;
  const send = (mark) => session.run("send", "--json", "--", address, `<guild id="${mark}">\nhello\n</guild>`);
  const end = () => {
    session.end();
    api.server.close();
    api.server.closeAllConnections();
  };
  await until(() => status() === "idle", 15000);
  await pause(1500);
  return { session, work, behavior: api.behavior, address, status, conversations, lines, received, send, end };
}
