#!/usr/bin/env node
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { basename } from "node:path";

type Terminal = { readonly address: string; readonly cwd: string; readonly argv: readonly string[] };

const folder = process.env.FAKE_HC_FOLDER ?? "";
const linesOf = (path: string): readonly string[] => {
  try {
    return readFileSync(path, "utf8").split("\n").filter(Boolean);
  } catch {
    return [];
  }
};
const terminals = (): readonly Terminal[] => linesOf(`${folder}/events`).map((line) => JSON.parse(line)).filter(({ type }) => type === "created").map(({ data }) => data);
const say = (terminal: string, state: string) =>
  appendFileSync(`${folder}/events`, `${JSON.stringify({ type: "status", terminal, data: { reported: true, status: { state, app: "claude-code" }, status_ms: Date.now() } })}\n`);

// The agent answers each message with the next of the answers that the test wrote for this bot.
function send(address: string, text: string): void {
  const terminal = terminals().findLast((one) => one.address === address);
  if (!terminal) throw new Error(`there is no terminal ${address}`);
  const { cwd, argv } = terminal;
  const bot = basename(cwd);
  const after = (option: string) => argv[argv.lastIndexOf(option) + 1] ?? "";
  const conversation = after(argv.includes("--resume") ? "--resume" : "--session-id");
  const [model, effort] = argv.includes("--model") ? [after("--model"), after("--effort")] : ["claude-opus-5-6", "high"];
  const place = `${process.env.HOME}/.claude/projects/${cwd.replaceAll(/[^a-zA-Z0-9]/g, "-")}`;
  const number = linesOf(`${folder}/received-${bot}`).length;
  const answer = JSON.parse(linesOf(`${folder}/answers-${bot}`)[number] ?? '"Done"');
  const write = (type: string, message: object) =>
    appendFileSync(`${place}/${conversation}.jsonl`, `${JSON.stringify({ type, uuid: `${type}-${number}`, timestamp: new Date().toISOString(), sessionId: conversation, cwd, ...(type === "assistant" && { effort }), message: { role: type, ...message } })}\n`);
  mkdirSync(place, { recursive: true });
  appendFileSync(`${folder}/received-${bot}`, `${JSON.stringify(text)}\n`);
  say(address, "working");
  write("user", { content: text });
  write("assistant", { id: `answer-${bot}-${number}`, model, usage: { input_tokens: 200, cache_creation_input_tokens: 1000, cache_read_input_tokens: 40_000, output_tokens: 30 }, content: [{ type: "text", text: answer }], stop_reason: "end_turn" });
  say(address, "done");
  console.log(JSON.stringify({ started: true }));
}

const [command, ...rest] = process.argv.slice(2);
if (command === "send") {
  const [address = "", text = ""] = rest.slice(rest.indexOf("--") + 1);
  send(address, text);
} else {
  await import("../../tests/fakes/hc.ts");
  if (command === "run") say(terminals().at(-1)?.address ?? "", "idle");
}
