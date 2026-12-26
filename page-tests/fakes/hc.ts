#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";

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
const say = (terminal: string, state: string, program: object = {}) =>
  appendFileSync(`${folder}/events`, `${JSON.stringify({ type: "status", terminal, data: { ...program, reported: true, status: { state, app: "claude-code" }, status_ms: Date.now() } })}\n`);

type Result = { readonly result: "done" | "not-finished" | "needs-user"; readonly text: string; readonly waitsFor?: string };
// The agent changes the description of a bot with the command of the team.
type Describe = { readonly describes: string; readonly version: number; readonly text: string; readonly waitsFor?: string };
// The agent chooses the class of a bot with the command of the team.
type Look = { readonly dresses: string; readonly version: number; readonly class: string; readonly waitsFor?: string };
// The agent turns another bot off with the command of the team.
type Stop = { readonly turnsOff: string; readonly reason: string; readonly waitsFor?: string };
// The agent writes to another bot with the command of the team.
type Letter = { readonly writesTo: string; readonly text: string; readonly waitsFor?: string };
// The agent runs any command of `guild board`.
type Board = { readonly boards: readonly string[]; readonly waitsFor?: string };
// The agent runs any other command of `guild team`.
type Organize = { readonly organizes: readonly string[]; readonly waitsFor?: string };

function commandOf(answer: Result | Describe | Look | Stop | Letter | Organize | Board, received: string): readonly [command: string, given: readonly string[]] {
  const command = `'${folder}/team/bin/guild'`;
  if ("describes" in answer) return [`${command} team`, ["describe", answer.describes, "--version", String(answer.version), answer.text]];
  if ("dresses" in answer) return [`${command} team`, ["look", answer.dresses, "--version", String(answer.version), "--class", answer.class]];
  if ("turnsOff" in answer) return [`${command} stop`, [answer.turnsOff, "--reason", answer.reason]];
  if ("boards" in answer) return [`${command} board`, answer.boards];
  if ("organizes" in answer) return [`${command} team`, answer.organizes];
  if ("writesTo" in answer) return [`${command} message`, [answer.writesTo, answer.text]];
  return [/^('.*' card result \S+ --run \d+) done/m.exec(received)?.[1] ?? "exit 1", [answer.result, answer.text]];
}

// The agent answers each message with the next of the answers that the test wrote for this bot.
function send(address: string, text: string, isInTurn = false): void {
  const terminal = terminals().findLast((one) => one.address === address);
  if (!terminal) throw new Error(`there is no terminal ${address}`);
  const { cwd, argv } = terminal;
  const bot = basename(cwd);
  const after = (option: string) => argv[argv.lastIndexOf(option) + 1] ?? "";
  const conversation = after(argv.includes("--resume") ? "--resume" : "--session-id");
  const [model, effort] = argv.includes("--model") ? [after("--model"), after("--effort")] : ["claude-opus-5-6", "high"];
  const place = `${process.env.HOME}/.claude/projects/${cwd.replaceAll(/[^a-zA-Z0-9]/g, "-")}`;
  const number = linesOf(`${folder}/received-${bot}`).length - Number(isInTurn);
  const answer: string | Result | Describe | Look | Stop | Letter | Organize | Board = JSON.parse(linesOf(`${folder}/answers-${bot}`)[number] ?? '"Done"');
  const write = (type: string, message: object) =>
    appendFileSync(`${place}/${conversation}.jsonl`, `${JSON.stringify({ type, uuid: `${type}-${number}`, timestamp: new Date().toISOString(), sessionId: conversation, cwd, ...(type === "assistant" && { effort }), message: { role: type, ...message } })}\n`);
  if (!isInTurn) {
    mkdirSync(place, { recursive: true });
    appendFileSync(`${folder}/received-${bot}`, `${JSON.stringify(text)}\n`);
    say(address, "working");
    write("user", { content: text });
    console.log(JSON.stringify({ started: true }));
    // A result comes from a program of the agent, after the message arrived.
    if (typeof answer !== "string") {
      const turn = spawn(process.execPath, [fileURLToPath(import.meta.url), "turn", address, text], { detached: true, stdio: "ignore" });
      // The turn goes on after this program ends, so the stop of the server waits for it too.
      appendFileSync(`${folder}/programs`, `${turn.pid}\n`);
      return turn.unref();
    }
  } else if (typeof answer !== "string") {
    say(address, "working", { pid: process.pid });
    while (answer.waitsFor && !existsSync(`${folder}/${answer.waitsFor}`)) {
      // The test ended with this turn open, so what it waits for never comes.
      if (existsSync(`${folder}/stopped`)) return;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
    const [command, given] = commandOf(answer, text);
    const { stdout, stderr } = spawnSync("/bin/sh", ["-c", `${command} "$@"`, "sh", ...given], { encoding: "utf8" });
    write("user", { content: [{ type: "tool_result", tool_use_id: "result", content: stdout + stderr }] });
  }
  write("assistant", { id: `answer-${bot}-${number}`, model, usage: { input_tokens: 200, cache_creation_input_tokens: 1000, cache_read_input_tokens: 40_000, output_tokens: 30 }, content: [{ type: "text", text: typeof answer === "string" ? answer : "I gave the result." }], stop_reason: "end_turn" });
  say(address, "done");
}

const [command, ...rest] = process.argv.slice(2);
if (command === "send") {
  const [address = "", text = ""] = rest.slice(rest.indexOf("--") + 1);
  send(address, text);
} else if (command === "turn") {
  const [address = "", text = ""] = rest;
  send(address, text, true);
} else if (command === "read") {
  // The empty box of the agent, with no menu open.
  console.log(JSON.stringify({ text: "❯\n  ? for shortcuts\n" }));
} else {
  // A test that holds `run` waits for this to know that it began.
  if (command === "run") writeFileSync(`${folder}/run-began`, "");
  await import("../../tests/fakes/hc.ts");
  if (command === "run") say(terminals().at(-1)?.address ?? "", "idle");
}
