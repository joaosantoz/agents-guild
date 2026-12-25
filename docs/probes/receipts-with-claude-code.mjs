import { execFile, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createClaudeConversations } from "../../server/adapters/claude/conversations.ts";
import { turnOfReceipt } from "../../server/core/team/turn.ts";
import { pause, privateSession } from "./session.mjs";

const claude = realpathSync(execFileSync("/bin/sh", ["-c", "command -v claude"], { encoding: "utf8" }).trim());
const key = `sk-ant-api03-${"x".repeat(80)}`;
const longest = 150_000;
const started = Date.now();
const session = privateSession(process.argv[2] ?? "hc");
const conversations = createClaudeConversations(`${session.root}/home`);
const results = [];
let isBroken = false;
const isLate = () => isBroken || Date.now() - started > longest;

async function until(check, limit = 15_000) {
  const last = Date.now() + limit;
  while (!check() && Date.now() < last && !isLate()) await pause(20);
}

const hc = (...options) => new Promise((resolve) => {
  execFile(process.argv[2] ?? "hc", options, { env: session.environment, encoding: "utf8", timeout: 12_000 }, (error, output) => resolve(error ? { failure: String(error) } : JSON.parse(output)));
});

const says = (text, delay = 0) => ({ delay, reason: "end_turn", block: { type: "text", text: "" }, delta: { type: "text_delta", text } });
const uses = (name, input) => ({ reason: "tool_use", block: { type: "tool_use", name, input: {} }, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } });
const runs = (command, more = {}) => uses("Bash", { command, description: "Made-up step", ...more });
const leaves = (seconds) => runs(`sleep ${seconds}`, { run_in_background: true });
const helper = (isBackground) => uses("Agent", { description: "Made-up helper", prompt: "made-up-help", subagent_type: "general-purpose", run_in_background: isBackground });

function reply(response, model, { reason, block, delta }) {
  const usage = { input_tokens: 1, output_tokens: 1 };
  const message = { id: `msg_${randomUUID()}`, type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage };
  const content = block.type === "tool_use" ? { ...block, id: `toolu_${randomUUID().replaceAll("-", "")}` } : block;
  const events = [
    ["message_start", { message }],
    ["content_block_start", { index: 0, content_block: content }],
    ["content_block_delta", { index: 0, delta }],
    ["content_block_stop", { index: 0 }],
    ["message_delta", { delta: { stop_reason: reason, stop_sequence: null }, usage }],
    ["message_stop", {}],
  ];
  response.writeHead(200, { "content-type": "text/event-stream" }).end(events.map(([type, value]) => `event: ${type}\ndata: ${JSON.stringify({ type, ...value })}\n\n`).join(""));
}

async function openAgent(name) {
  const folder = `${session.root}/${name}`;
  const agent = { name, folder, steps: [], ofHelper: [], fails: false };
  mkdirSync(folder);
  const server = createServer(async (request, response) => {
    const body = JSON.parse(Buffer.concat(await request.toArray()).toString() || "{}");
    if (!body.messages || request.url.includes("count_tokens")) return response.writeHead(200, { "content-type": "application/json" }).end('{"input_tokens":1}');
    const texts = body.messages.filter(({ role }) => role === "user").map(({ content }) => JSON.stringify(content));
    if (!body.tools?.length || texts.at(-1).includes("create a detailed summary")) return reply(response, body.model, says("made-up summary"));
    if (texts[0].includes("made-up-help")) return reply(response, body.model, agent.ofHelper.shift() ?? says("helped"));
    if (agent.fails) return response.writeHead(400, { "content-type": "application/json", "x-should-retry": "false" }).end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "made-up error" } }));
    const step = agent.steps.shift() ?? says("made-up answer");
    await pause(step.delay ?? 0);
    return reply(response, body.model, step);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const given = `${session.root}/${name}.receipts`;
  writeFileSync(`${folder}/save.sh`, `receipt=$(uuidgen | tr -d - | tr A-F a-f)\necho "$receipt" >> '${given}'\necho "Result saved. Receipt: guild-receipt-$receipt"\n`);
  writeFileSync(`${session.root}/${name}.sh`, `export ANTHROPIC_API_KEY=${key} ANTHROPIC_BASE_URL=http://127.0.0.1:${server.address().port} CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 DISABLE_AUTOUPDATER=1\nexec '${claude}' --permission-mode manual --allowedTools Bash Agent\n`);
  const { address } = await hc("run", "--bg", "--json", "--no-parent", "--cwd", folder, "--", "/bin/sh", `${session.root}/${name}.sh`);
  const place = `${session.root}/home/.claude/projects/${folder.replace(/[^a-zA-Z0-9]/g, "-")}`;
  const lines = () => (existsSync(place) ? readdirSync(place) : []).filter((file) => file.endsWith(".jsonl")).flatMap((file) => readFileSync(`${place}/${file}`, "utf8").split("\n").slice(0, -1));
  return Object.assign(agent, {
    lines,
    save: `sh ${folder}/save.sh`,
    receipts: () => (existsSync(given) ? readFileSync(given, "utf8").trim().split("\n") : []),
    status: async () => (await hc("get", "--json", address)).status?.state,
    send: (text) => hc("send", "--json", "--", address, text),
    stop: () => hc("interrupt", "--json", "--timeout=2", "--", address),
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  });
}

async function quiet(agent) {
  let [count, since] = [0, Date.now()];
  await until(() => {
    const now = agent.lines().length;
    if (now !== count) [count, since] = [now, Date.now()];
    return !agent.steps.length && Date.now() - since > 700;
  });
}

async function turnWith(agent, receipt, begun) {
  const found = receipt && (await conversations.findReceipt(agent.folder, receipt, begun));
  if (!found) return { turn: "not found" };
  const read = async (position) => {
    const { entries, position: next, hasMore } = await conversations.read(agent.folder, found.conversation, position);
    return hasMore ? [...entries, ...(await read(next))] : entries;
  };
  const before = (await read(null)).filter(({ kind, text }) => kind === "began" || kind === "ended" || kind === "receipt" || (kind === "received" && text.startsWith("case ")));
  const first = before.findIndex((entry) => entry.receipt === receipt);
  const start = before.slice(0, first).findLast(({ kind }) => kind === "began" || kind === "received");
  return { turn: turnOfReceipt(await read(found.position), receipt).turn.kind, by: start?.kind === "began" ? "work" : start?.text };
}

let number = 0;
async function attempt(agent, name, steps, expected, { by = "message", count = 1, after = async () => {} } = {}) {
  if (isLate()) return;
  const text = `case ${++number}`;
  const known = agent.receipts().length;
  const begun = Date.now();
  agent.steps.push(...steps);
  const { failure } = await agent.send(text);
  await until(() => agent.receipts().length >= known + count);
  await after();
  await quiet(agent);
  if (failure || (await agent.status()) === "blocked") isBroken = true;
  for (const receipt of agent.receipts().slice(known, known + count)) {
    const got = await turnWith(agent, receipt, begun);
    const isRight = got.turn === expected && (got.turn === "not found" || got.by === (by === "message" ? text : by));
    results.push({ name, isRight, ...got });
  }
  if (agent.receipts().length < known + count) results.push({ name, isRight: false, turn: failure ?? "the command didn't run" });
}

const times = async (count, run) => {
  for (let index = 0; index < count && !isLate(); index++) await run(index);
};

const plans = [
  (agent) => times(10, () => attempt(agent, "in the turn of the message", [runs(agent.save), says("done")], "finished")),
  (agent) => times(10, () => attempt(agent, "in the turn that the end of a work began", [leaves(1.5), says("started"), runs(agent.save), says("done")], "finished", { by: "work" })),
  (agent) => times(18, (index) => attempt(agent, "around the end of the turn of the message", [leaves(0.6), says("started", 250 + index * 60), runs(agent.save), says("done")], "finished", { by: "work" })),
  async (agent) => {
    await times(5, () => attempt(agent, "after a work that ended in the middle of the turn", [leaves(0.6), runs("sleep 1.5"), runs(agent.save), says("done")], "finished"));
    await times(3, () => attempt(agent, "two in one turn", [runs(agent.save), runs(agent.save), says("done")], "finished", { count: 2 }));
    await times(3, () => attempt(agent, "with the output hidden", [runs(`${agent.save} > /dev/null`), says("done")], "not found"));
    await times(3, () => attempt(agent, "after 26,000 characters", [runs(`seq 1 5500; ${agent.save}`), says("done")], "finished"));
    await times(3, () => attempt(agent, "after 31,000 characters", [runs(`seq 1 6500; ${agent.save}`), says("done")], "not found"));
  },
  async (agent) => {
    await times(6, async (index) => {
      agent.ofHelper = [runs(agent.save), says("helped")];
      await attempt(agent, "run by a subagent", [helper(index % 2 === 1), says("done")], "not found");
    });
    await times(5, async () => {
      await attempt(agent, "the turn fails after it", [runs(`${agent.save}; sleep 0.5`)], "failed", { after: async () => { agent.fails = true; } });
      agent.fails = false;
    });
    await attempt(agent, "the turn is interrupted after it", [runs(agent.save), says("never", 8000)], "stopped", { after: async () => {
      await pause(1000);
      await agent.stop();
    } });
  },
  async (agent) => {
    await times(3, async () => {
      await attempt(agent, "before /clear", [runs(agent.save), says("done")], "finished", { after: async () => {
        await quiet(agent);
        await agent.send("/clear");
        await pause(1200);
      } });
      await attempt(agent, "after /clear and before /compact", [runs(agent.save), says("done")], "finished", { after: async () => {
        await quiet(agent);
        await agent.send("/compact");
        await pause(2500);
      } });
      await attempt(agent, "after /compact", [runs(agent.save), says("done")], "finished");
    });
    await times(3, () => attempt(agent, "shown again in a later turn", [runs(agent.save), says("done")], "finished", { after: async () => {
      await quiet(agent);
      agent.steps.push(runs(`echo guild-receipt-${agent.receipts().at(-1)}`), says("shown"));
      await agent.send("show it");
    } }));
  },
];

const agents = [];
try {
  const places = plans.map((_, index) => `${session.root}/a${index}`);
  const projects = Object.fromEntries(places.map((place) => [place, { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true }]));
  writeFileSync(`${session.root}/home/.claude.json`, JSON.stringify({ hasCompletedOnboarding: true, theme: "dark", customApiKeyResponses: { approved: [key.slice(-20)], rejected: [] }, projects }));
  agents.push(...(await Promise.all(plans.map((_, index) => openAgent(`a${index}`)))));
  await Promise.all(agents.map(async (agent, index) => {
    while ((await agent.status()) !== "idle" && !isLate()) await pause(300);
    await pause(1500);
    await plans[index](agent);
  }));
} finally {
  Object.entries(Object.groupBy(results, ({ name }) => name)).forEach(([name, all]) => {
    const wrong = all.filter(({ isRight }) => !isRight);
    console.log(`${name}: ${all.length - wrong.length} of ${all.length}, ${all[0].turn}${wrong.length ? ` WRONG ${JSON.stringify(wrong)}` : ""}`);
  });
  console.log(`${isLate() ? "STOPPED EARLY, " : ""}${Math.round((Date.now() - started) / 1000)} s`);
  agents.forEach(({ close }) => close());
  session.end();
}
process.exit(0);
