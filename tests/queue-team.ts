import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import type { TestContext } from "node:test";
import type { QueueView } from "../contract/queue.ts";
import { root, run } from "./running.ts";
import { privateSession, realHc, type Session, until } from "./sessions.ts";
import { rowsIn } from "./team-folders.ts";

export const hc = realHc();

export const skip = hc === null && "hc isn't installed";

export const request = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;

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
const draw = (...lines) => process.stdout.write("\\u001b[2J\\u001b[H" + lines.join("\\r\\n"));
// A menu that the agent doesn't tell to hc, as long as this file exists when a conversation opens again.
let hasMenu = process.argv[3] === "--resume" && existsSync(root + "/menu");
process.stdin.on("data", (keys) => {
  if (hasMenu) {
    appendFileSync(root + "/typed-in-menu", keys);
    if (!String(keys).endsWith("\\r")) return;
    hasMenu = false;
    return draw("❯", "  ? for shortcuts");
  }
  typed += keys;
  if (!/<\\/guild>[^]*\\r$/.test(typed)) return;
  const text = typed.replaceAll(/\\u001b\\[20[01]~/g, "").replaceAll("\\r", "\\n").trim();
  typed = "";
  say("working");
  write("user", { content: text });
  if (text.includes("tell bay")) writeFileSync(root + "/answer", spawnSync(root + "/team/bin/guild", ["message", "bay", "from ant"], { encoding: "utf8" }).stdout);
  if (text.includes("start bay")) spawnSync(root + "/team/bin/guild", ["start", "bay"], { encoding: "utf8" });
  if (text.includes("stop bay")) spawnSync(root + "/team/bin/guild", ["stop", "bay", "--reason", "It works too long"]);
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
  if (text.includes("call each other")) spawnSync(root + "/team/bin/guild", ["room", "write", "plans", "@" + other + " call each other, " + process.pid + " " + count]);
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
if (hasMenu) draw("❯ 1. Resume from summary (instant, recommended)", "  2. Resume full session as-is", "", "enter to confirm · esc to cancel");
else draw("❯", "  ? for shortcuts");
say("idle");
`;

export async function serve(context: TestContext, session: Session, configuration: object = {}) {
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

export async function teamOf(context: TestContext, names: readonly string[], prepare: (session: Session) => object = () => ({})) {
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

export const states = (path: string) => rowsIn(path, "select state from delivery order by id").flat();

export const within = async (milliseconds: number, isTrue: () => boolean) => {
  const limit = Date.now() + milliseconds;
  while (!isTrue()) {
    assert.ok(Date.now() < limit, "waited too long");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};

export function withLateClock({ folder, options }: Session): object {
  writeFileSync(`${folder}/clock`, String(Date.now()));
  Object.assign(options.environment, { LATE_CLOCK_FILE: `${folder}/clock`, NODE_OPTIONS: `--import=${root}tests/late-clock.mjs` });
  return {};
}

export const askAll = (server: Awaited<ReturnType<typeof serve>>, texts: readonly string[]) => Promise.all(texts.map((text, index) => server.post("messages", { request: request(index + 1), project: 1, to: [index + 1], text })));

export const statesOf = (server: Awaited<ReturnType<typeof serve>>) => server.team()?.bots.map(({ state }) => state.kind) ?? [];
