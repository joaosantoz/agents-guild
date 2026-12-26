// One private hc, one real Claude Code without network, and a made-up model whose answers each case writes.
import { execFile, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { pause, privateSession } from "./session.mjs";

const claude = realpathSync(execFileSync("/bin/sh", ["-c", "command -v claude"], { encoding: "utf8" }).trim());
const key = `sk-ant-api03-${"x".repeat(80)}`;

export async function until(check, longest = 15_000) {
  const limit = Date.now() + longest;
  while (!check() && Date.now() < limit) await pause(20);
  return check();
}

const textOf = (content) => (typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? (part.type === "tool_result" ? `[result ${textOf(part.content)}]` : "")).join("\n"));

// `seconds` is how long the text of an answer takes to be written.
export const says = (text, seconds = 0) => ({ blocks: [{ text }], seconds, reason: "end_turn" });
export const uses = (tool, input, seconds = 0) => ({ blocks: [...(seconds ? [{ text: "x" }] : []), { tool, input }], seconds, reason: "tool_use" });
export const sleeps = (seconds) => uses("Bash", { command: `sleep ${seconds}`, description: "Made-up work" });

async function writeAnswer(response, model, { blocks, seconds, reason }) {
  const send = (type, value = {}) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...value })}\n\n`);
  response.writeHead(200, { "content-type": "text/event-stream" });
  send("message_start", { message: { id: `msg_${randomUUID()}`, type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
  for (const [index, { text, tool, input }] of blocks.entries()) {
    send("content_block_start", { index, content_block: tool ? { type: "tool_use", id: `toolu_${randomUUID().replaceAll("-", "")}`, name: tool, input: {} } : { type: "text", text: "" } });
    for (let step = 0; !tool && step < seconds * 10 && !response.destroyed; step += 1) {
      send("content_block_delta", { index, delta: { type: "text_delta", text: `word${step} ` } });
      await pause(100);
    }
    send("content_block_delta", { index, delta: tool ? { type: "input_json_delta", partial_json: JSON.stringify(input) } : { type: "text_delta", text } });
    send("content_block_stop", { index });
  }
  send("message_delta", { delta: { stop_reason: reason, stop_sequence: null }, usage: { output_tokens: 1 } });
  send("message_stop");
  response.end();
}

// `requests` has the whole text that the model received in each request of the main conversation.
async function madeUpModel() {
  const model = { plan: [], requests: [] };
  const server = createServer(async (request, response) => {
    const body = JSON.parse(Buffer.concat(await request.toArray()).toString() || "{}");
    if (!body.messages || request.url.includes("count_tokens")) return response.writeHead(200, { "content-type": "application/json" }).end('{"input_tokens":1}');
    if (!body.tools?.length) return writeAnswer(response, body.model, says("made-up title"));
    model.requests.push(body.messages.map(({ content }) => textOf(content)).join("\n"));
    return writeAnswer(response, body.model, model.plan.shift() ?? says("made-up answer"));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return Object.assign(model, { url: `http://127.0.0.1:${server.address().port}`, close: () => (server.close(), server.closeAllConnections()) });
}

// No network, no keychain and no settings of the user.
const profile = `(version 1)
(allow default)
(deny network-outbound)
(allow network-outbound (remote ip "localhost:*"))
(allow network-outbound (remote unix-socket))
(deny file-read-data file-write* (subpath "${homedir()}/Library/Keychains") (subpath "/Library/Keychains") (subpath "${homedir()}/.claude") (literal "${homedir()}/.claude.json"))
(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd.xpc") (global-name "com.apple.secd"))
`;

export async function openTurns() {
  const session = privateSession("hc");
  const model = await madeUpModel();
  const { root } = session;
  const work = `${root}/work`;
  [work, `${root}/home/.claude`].forEach((folder) => mkdirSync(folder));
  writeFileSync(`${root}/home/.claude.json`, JSON.stringify({ hasCompletedOnboarding: true, theme: "dark", customApiKeyResponses: { approved: [key.slice(-20)], rejected: [] }, projects: { [work]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } } }));
  writeFileSync(`${root}/home/.claude/settings.json`, JSON.stringify({ permissions: { allow: ["Bash(sleep:*)"] } }));
  writeFileSync(`${root}/profile.sb`, profile);
  writeFileSync(`${root}/start.sh`, `#!/bin/sh\nexport ANTHROPIC_API_KEY=${key} ANTHROPIC_BASE_URL=${model.url} CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 DISABLE_AUTOUPDATER=1\nexec /usr/bin/sandbox-exec -f '${root}/profile.sb' '${claude}' "$@"\n`);
  const start = (...more) => session.run("run", "--bg", "--json", "--no-parent", "--cwd", work, "--", "/bin/sh", `${root}/start.sh`, "--permission-mode", "default", ...more).address;
  let address = start();
  const info = () => session.run("get", "--json", address);
  const status = () => info().status?.state ?? null;
  const isIdle = () => ["idle", "done"].includes(status());
  const folder = `${root}/home/.claude/projects/${work.replace(/[^a-zA-Z0-9]/g, "-")}`;
  const conversation = () => (existsSync(folder) ? readdirSync(folder) : []).find((name) => name.endsWith(".jsonl"))?.replace(".jsonl", "") ?? null;
  const lines = () => (conversation() ? readFileSync(`${folder}/${conversation()}.jsonl`, "utf8").split("\n").slice(0, -1).map((line) => JSON.parse(line)) : []);
  const kindOf = ({ type, operation, attachment }) => [type, operation ?? attachment?.type].filter(Boolean).join(" ");
  const quiet = async () => {
    await until(isIdle, 30_000);
    await pause(800);
  };
  await quiet();
  await pause(1500);
  return {
    session, model, work, status, isIdle, quiet, conversation,
    home: `${root}/home`,
    screen: () => session.run("read", "--json", address).text ?? "",
    keys: (...keys) => session.run("keys", "--json", address, ...keys),
    // The text as it is, and the answer of hc.
    send: (text, ...more) => new Promise((resolve) => execFile("hc", ["send", "--json", ...more, "--", address, text], { env: session.environment, encoding: "utf8" }, (error, out, problem) => resolve(error ? JSON.parse(problem).error.kind : "typed"))),
    begin: async (...plan) => {
      model.plan = plan;
      const before = model.requests.length;
      await session.run("send", "--json", "--", address, "begin");
      await until(() => model.requests.length > before);
      await pause(1200);
      // hc can take a moment to see that the turn began.
      await until(() => status() === "working", 3000);
    },
    // The kinds of the lines that have this mark, in their order.
    linesOf: (mark) => lines().filter((line) => JSON.stringify(line).includes(`id=\\"${mark}\\"`)).map(kindOf),
    timesOf: (mark) => Math.max(0, ...model.requests.map((text) => text.split(`<guild id="${mark}"`).length - 1)),
    dieAndResume: async () => {
      const resumed = conversation();
      process.kill(info().pid, "SIGKILL");
      await pause(1500);
      model.plan = [];
      address = start("--resume", resumed);
      await quiet();
    },
    end: () => {
      session.end();
      model.close();
    },
  };
}
