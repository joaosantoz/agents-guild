// node later-turns-with-claude-code.mjs CASE TIMES: to which answer does the text of a turn begun by the end of a work belong?
// Cases: one, same, same-middle, same-tool, different, different-middle, different-tool, between, direct-turn, direct-turn-tool, message, message-tool, subagent, restart, chain and clear.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createClaudeConversations } from "../../server/adapters/claude/conversations.ts";
import { laterTurnsOf } from "../../server/core/team/later-turns.ts";
import { createTurnReader } from "../../server/core/team/turn-reader.ts";
import { pause, privateSession } from "./session.mjs";
const [mode, times] = [process.argv[2], Number(process.argv[3])];
const claude = realpathSync(execFileSync("/bin/sh", ["-c", "command -v claude"], { encoding: "utf8" }).trim());
const key = `sk-ant-api03-${"x".repeat(80)}`;
const session = privateSession("hc"); const { root } = session; const work = `${root}/work`; mkdirSync(work); mkdirSync(`${root}/home/.claude`);

// The made-up model. Every answer says which messages and notices it saw for the first time: that is the truth to compare with.
const plans = new Map(); const said = new Set(); let calls = 0; let slow = 0; let chain = 0;
const textOf = (content) => (typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? (part.type === "tool_result" ? textOf(part.content) : "")).join("\n"));
const plain = (text) => ({ start: { type: "text", text: "" }, delta: { type: "text_delta", text }, reason: "end_turn" });
const tool = (name, input) => ({ start: { type: "tool_use", id: `toolu_${randomUUID().replaceAll("-", "")}`, name, input: {} }, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) }, reason: "tool_use" });
const command = (end) => tool("Bash", { command: `while [ $(date +%s) -lt ${end} ]; do sleep 0.05; done`, description: "Made-up tests", run_in_background: true });
async function blockFor({ messages, tools = [] }) {
  const all = messages.filter(({ role }) => role !== "assistant").map(({ content }) => textOf(content)).join("\n");
  if (all.includes("made-up subagent work") && !all.includes("<guild id=")) { await pause(5000); return plain("the subagent ended"); }
  if (!tools.length) return plain("side answer");
  const marks = [...new Set([...all.matchAll(/<guild id="([^"]*)"/g)].map(([, mark]) => mark))].filter((mark) => !said.has(mark));
  const next = marks.map((mark) => plans.get(mark)?.shift()).find(Boolean);
  if (next) return next.wait ? (await pause(next.wait), next.block ?? blockFor({ messages, tools })) : next.block;
  const keysOf = () => [...new Set([...all.matchAll(/<task-id>([^<]+)<\/task-id>/g)].map(([, id]) => id))].filter((id) => !said.has(id));
  const keys = keysOf();
  if (keys.length && chain > 0) { chain -= 1; return command(Math.ceil(Date.now() / 1000) + 3); }
  if (keys.length && slow === -1) { slow = 1500; return tool("Bash", { command: "sleep 2", description: "Made-up foreground" }); }
  if (keys.length && slow) await pause(slow);
  [...marks, ...keys].forEach((one) => said.add(one));
  return plain(`saw ${[...marks, ...keys].join("+") || "nothing"}`);
}
const server = createServer(async (request, response) => {
  const body = JSON.parse(Buffer.concat(await request.toArray()).toString() || "{}");
  if (!body.messages || request.url.includes("count_tokens")) return response.writeHead(200, { "content-type": "application/json" }).end('{"input_tokens":1}');
  if (++calls > 300) return response.writeHead(400).end("{}");
  const { start, delta, reason } = await blockFor(body);
  if (response.destroyed) return;
  const message = { id: `msg_${randomUUID()}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.end([["message_start", { message }], ["content_block_start", { index: 0, content_block: start }], ["content_block_delta", { index: 0, delta }], ["content_block_stop", { index: 0 }], ["message_delta", { delta: { stop_reason: reason, stop_sequence: null }, usage: { output_tokens: 1 } }], ["message_stop", {}]].map(([type, value]) => `event: ${type}\ndata: ${JSON.stringify({ type, ...value })}\n\n`).join(""));
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
writeFileSync(`${root}/home/.claude.json`, JSON.stringify({ hasCompletedOnboarding: true, theme: "dark", customApiKeyResponses: { approved: [key.slice(-20)], rejected: [] }, projects: { [work]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } } }));
writeFileSync(`${root}/home/.claude/settings.json`, JSON.stringify({ permissions: { disableAutoMode: "disable", allow: ["Bash", "Agent", "Task"] } }));
writeFileSync(`${root}/start.sh`, `#!/bin/sh\nexport ANTHROPIC_API_KEY=${key} ANTHROPIC_BASE_URL=http://127.0.0.1:${server.address().port} CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 DISABLE_AUTOUPDATER=1\nexec '${claude}' "$@"\n`, { mode: 0o700 });
const folder = `${root}/home/.claude/projects/${work.replace(/[^a-zA-Z0-9]/g, "-")}`; const conversation = randomUUID();
const filesNow = () => { try { return readdirSync(folder).filter((name) => name.endsWith(".jsonl")); } catch { return []; } };
const linesOf = (file = `${conversation}.jsonl`) => { try { return readFileSync(`${folder}/${file}`, "utf8").split("\n").filter(Boolean).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } }); } catch { return []; } };

const conversations = createClaudeConversations(`${root}/home`); let deliveries = 0; const begun = Date.now(); let address;
const turnOf = async (mark) => (await createTurnReader(Date.now).read({ delivery: ++deliveries, bot: 1, mark, folder: work, conversations, isOfRoom: true, find: () => conversations.find(work, mark, begun) }))?.turn ?? { kind: "absent" };
const entriesIn = async (name) => { const entries = []; for (let [position, hasMore] = [null, true]; hasMore; ) { const part = await conversations.read(work, name, position); entries.push(...part.entries); ({ position, hasMore } = part); } return entries; };
const status = () => session.run("get", "--json", address).status?.state;
const screen = () => execFileSync("hc", ["read", address], { env: session.environment, encoding: "utf8" });
const until = async (what, check, longest = 15_000) => { for (const end = Date.now() + longest; Date.now() < end; await pause(40)) if (await check()) return true; throw new Error(`waited too long: ${what}`); };
const send = (mark, ...plan) => { plans.set(mark, plan); session.run("send", "--json", "--", address, `<guild id="${mark}" from="user">\ngo\n</guild>`); };
const finished = (mark) => until(`the end of ${mark}`, async () => (await turnOf(mark)).kind === "finished");
const atRest = async () => { await until("rest", () => ["idle", "done"].includes(status()), 25_000); await pause(1300); await until("rest again", () => ["idle", "done"].includes(status()), 25_000); };
const inSeconds = (seconds) => Math.ceil(Date.now() / 1000) + seconds;
const later = () => linesOf().filter(({ type, origin }) => type === "user" && origin?.kind === "task-notification").length;
let wrong = 0;
try {
  ({ address } = session.run("run", "--bg", "--json", "--no-parent", "--cwd", work, "--", "/bin/sh", `${root}/start.sh`, "--session-id", conversation));
  await until("ready", () => ["idle", "done"].includes(status())); await pause(1000);
  for (let time = 0; time < times; time += 1) {
    const [a, b] = [`a${time}x`, `b${time}x`]; const before = later(); let note = ""; let answers = [a]; const end = inSeconds(mode === "different" || mode === "between" ? 5 : 4);
    slow = ["same-middle", "different-middle", "message", "restart"].includes(mode) ? 2500 : 300; if (mode.endsWith("-tool") && mode !== "direct-turn-tool") slow = -1; chain = mode === "chain" ? 1 : 0;
    const subagent = () => tool("Agent", { description: "Made-up review", prompt: "made-up subagent work", subagent_type: "general-purpose", run_in_background: true });
    const works = { same: [end, end], "same-middle": [end, end + 1], "same-tool": [end, end + 1], subagent: [] }[mode] ?? [end];
    send(a, ...works.map((one) => ({ block: command(one) })), ...(mode === "subagent" ? [{ block: subagent() }] : []));
    await finished(a);
    if (mode.startsWith("different")) { answers = [a, b]; send(b, { block: command(mode === "different" ? end : end + 1) }); await finished(b); }
    if (mode === "between") { send(b); await finished(b); }
    if (mode === "direct-turn") { send(b, { wait: Math.max(0, end * 1000 - Date.now()) + 1500 }); await finished(b); }
    if (mode === "direct-turn-tool") { send(b, { block: tool("Bash", { command: `sleep ${Math.max(1, end - Math.floor(Date.now() / 1000) + 1)}`, description: "Made-up foreground" }) }); await finished(b); }
    if (mode.startsWith("message")) { await until("the later turn", () => later() > before); await pause(600); send(b); await finished(b); }
    const owner = new Map(); const left = (answer) => [...owner].filter(([, other]) => other === answer).map(([id]) => id); const turnsNow = async (name = conversation) => { const entries = await entriesIn(name); return answers.flatMap((answer) => laterTurnsOf(entries, left(answer)).map((turn) => ({ answer, ...turn }))); }; const isEntering = ({ isOfAnswer, turn }) => isOfAnswer && turn.kind === "finished"; const collect = async () => { for (const answer of answers) { const turn = await turnOf(answer); (turn.works ?? []).forEach(({ key: id }) => owner.set(id, answer)); } };
    if (mode === "restart") { await collect(); await until("the later turn", () => later() > before); await pause(500); note = `in the middle: ${(await turnsNow()).filter(isEntering).length} texts; `; if (!note.includes(": 0")) wrong += 1; }
    if (mode === "clear") { const files = filesNow(); session.run("send", "--json", "--", address, "/clear"); await until("the new file", () => filesNow().length > files.length, 20_000); }
    await until("the end of the works", () => Date.now() > (Math.max(end, ...works) + 1) * 1000); await atRest(); if (mode === "chain") { await pause(3500); await atRest(); }
    await collect();
    // The truth: a text enters only if everything that the model saw in it is work of one answer.
    const seenIn = (text) => text.replace("saw ", "").split("+");
    const found = await turnsNow(); const entered = found.filter(isEntering).map(({ answer, turn }) => `${answer}: ${turn.answer}`);
    if (mode === "chain") { const works = found.flatMap(({ turn }) => (turn.works ?? []).map(({ key: id }) => id)); const next = laterTurnsOf(await entriesIn(conversation), works).filter(isEntering); note = `texts after the later one: ${next.length}; `; if (next.length !== 1) wrong += 1; }
    const texts = [...new Set((await entriesIn(conversation)).flatMap((entry) => (entry.kind === "reply" ? [entry.text] : [])))];
    const should = texts.filter((text) => seenIn(text).every((one) => owner.has(one) && owner.get(one) === owner.get(seenIn(text)[0]))).map((text) => `${owner.get(seenIn(text)[0])}: ${text}`);
    const isRight = [...should].sort().join() === [...entered].sort().join();
    if (!isRight) wrong += 1;
    const name = (one) => (owner.has(one) ? `work of ${owner.get(one)}` : one);
    console.log(`${mode} ${time} ${isRight ? "right" : "WRONG"} ${note}works=${[...owner.values()]} told=${JSON.stringify(found.map(({ answer, works: own, isOfAnswer, turn }) => `${answer} ${own.length} ${isOfAnswer ? "its own" : "of nobody"} ${turn.kind}`))} entered=${entered.length} answers=${JSON.stringify(await Promise.all([a, b].map(async (mark) => { const turn = await turnOf(mark); return turn.kind === "finished" ? seenIn(turn.answer).map(name).join("+") : turn.kind; })))}`);
    if (mode === "clear") { for (const file of filesNow()) console.log(`  ${file === `${conversation}.jsonl` ? "first file" : "new file"}: ${(await turnsNow(file.replace(".jsonl", ""))).length} later turns`); break; }
  }
  console.log(`${mode}: ${wrong} wrong; calls ${calls}`);
} catch (error) { console.log(mode, "FAILED", error.message, screen().split("\n").filter((line) => line.trim()).slice(-14).join("\n")); }
finally { session.end(); server.close(); server.closeAllConnections(); }
