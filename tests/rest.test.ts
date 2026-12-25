import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createClaudeRest } from "../server/adapters/claude/rest.ts";
import { createMessages } from "../server/core/messages/messages.ts";
import type { SessionBot } from "../server/core/ports/sessions.ts";
import type { Terminal } from "../server/core/ports/terminals.ts";
import { seenIn } from "../server/core/team/seen.ts";
import type { TeamProgram } from "../server/core/team/sessions.ts";
import { createEnterProof } from "../server/core/team/enter-proof.ts";
import { claude, claudeLine, header, type Line, text, time } from "./conversation-kinds.ts";
import { temporaryFolder } from "./team-folders.ts";

const at = (second: number) => Date.parse(time(second));
const said = (line: Line, second: number): Line => ({ ...line, timestamp: time(second) });
const ended = (second: number): Line => said(claudeLine("assistant", { content: text("answer"), stop_reason: "end_turn" }), second);
const calls = claudeLine("assistant", { content: [{ type: "tool_use", id: "t", name: "Bash", input: {} }], stop_reason: "tool_use" });
const notice = claudeLine("user", { content: "<task-notification>" }, { origin: { kind: "task-notification" } });
const enqueued: Line = { type: "queue-operation", operation: "enqueue", timestamp: time(6), content: "x" };

function files(context: TestContext, ...lines: readonly Line[]) {
  const root = temporaryFolder(context);
  const folder = join(root, "maple");
  const place = join(root, claude.place(folder));
  mkdirSync(folder);
  mkdirSync(place, { recursive: true });
  const path = join(place, "one.jsonl");
  writeFileSync(path, "");
  const add = (...more: readonly Line[]) => more.forEach((line) => appendFileSync(path, `${JSON.stringify(line)}\n`));
  add(...lines);
  const rest = createClaudeRest(root);
  return { add, path, since: () => rest.restingSince(folder, "one"), after: (second: number) => rest.receivedAfter(folder, "one", at(second)) };
}

test("Claude Code rests from the end of its last turn, when nothing began after it", async (context) => {
  const first = [claude.received(header("one")), calls, claude.toolResult("x"), ended(5)];
  const sidechain = { ...calls, isSidechain: true };
  const cases: Readonly<Record<string, readonly [readonly Line[], number | null]>> = {
    "an ended turn": [first, at(5)],
    "lines that aren't of a turn": [[...first, { type: "system", timestamp: time(7) }, { type: "queue-operation", operation: "dequeue", timestamp: time(7) }, sidechain], at(5)],
    "a command of the terminal, such as /model": [[...first, claudeLine("user", { content: "<command-name>/model</command-name>" }), claudeLine("user", { content: "<local-command-stdout>x</local-command-stdout>" })], at(5)],
    "an error that ended the turn": [[...first, said(claudeLine("assistant", { content: text("error") }, { isApiErrorMessage: true }), 8)], at(8)],
    "a thought before the text of the same answer": [[...first, claude.received("go"), claudeLine("assistant", { content: [{ type: "thinking", thinking: "x" }], stop_reason: "end_turn" })], null],
    "a tool that runs": [[...first, claude.received("go"), calls], null],
    "a tool that answered": [[...first, claude.received("go"), calls, claude.toolResult("x")], null],
    "a text of the user": [[...first, claude.received("go")], null],
    "a line that the agent wrote as the user": [[...first, claudeLine("user", { content: "go on" }, { isMeta: true })], null],
    "a notice of an end": [[...first, notice], null],
    "a notice that waits": [[...first, enqueued], null],
    "a message that waited": [[...first, { type: "attachment", timestamp: time(6), attachment: { type: "queued_command", prompt: "x" } }], null],
    "nothing": [[], null],
  };
  for (const [name, [lines, expected]] of Object.entries(cases)) assert.equal(await files(context, ...lines).since(), expected, name);
});

test("the end of a turn is found behind long lines, and a line that is still cut doesn't count", async (context) => {
  const { add, since, path } = files(context, ended(5), { type: "api-request-blob", data: "x".repeat(700_000) }, { type: "system", data: "x".repeat(300_000) });
  assert.equal(await since(), at(5));
  add(ended(6));
  appendFileSync(path, JSON.stringify(claude.received("go")).slice(0, 20));
  assert.equal(await since(), at(6));
});

test("only a text received after the Enter is read, without the commands of the terminal and the notices", async (context) => {
  const { after } = files(context, said(claude.received("before"), 4), said(claude.received("hello"), 6), said(claudeLine("user", { content: "<command-name>/model</command-name>" }), 7), said(notice, 8), ended(9));
  assert.deepEqual([await after(5), await after(7)], [["hello"], []]);
});

const terminal = { address: { machine: null, terminal: "t1" }, createdAtMilliseconds: 5 };
const bot = { id: 3, session: { id: 7, terminal } } as SessionBot;

function proof(answers: readonly (readonly string[])[], isAtRest = true) {
  const asked: (readonly number[])[] = [];
  const waits: number[] = [];
  const enterProof = createEnterProof({
    sessions: { bots: () => [3], bot: () => bot },
    background: { isAtRest: (id, session) => isAtRest && id === 3 && session === 7, receivedAfter: async (...of) => answers[asked.push(of) - 1] ?? [] },
    now: () => 100,
    after: (milliseconds, run) => {
      waits.push(milliseconds);
      setImmediate(run);
      return () => undefined;
    },
  });
  return { enterProof, asked, waits };
}

test("the proof of an Enter is a text of the user, read each second for 10 s, and never a message of the app", async () => {
  const typed = proof([[], [header("one")], ["hello"]]);
  assert.equal(await typed.enterProof(terminal)?.(), true);
  assert.deepEqual([typed.asked, typed.waits], [[[3, 7, 100], [3, 7, 100], [3, 7, 100]], [1000, 1000, 1000]]);
  const menu = proof([]);
  assert.equal(await menu.enterProof(terminal)?.(), false);
  assert.equal(menu.asked.length, 10);
});

test("another terminal, and a bot that isn't at rest, need no proof", () => {
  assert.equal(proof([]).enterProof({ ...terminal, createdAtMilliseconds: 6 }), null);
  assert.equal(proof([], false).enterProof(terminal), null);
});

function box(isAtRest = true) {
  const session = terminal;
  const answer = Promise.withResolvers<boolean>();
  const now = { state: "working" as "working" | "done", isAtRest, turn: 0 };
  const proofs = { asked: 0, begun: 0 };
  const messages = createMessages({
    terminals: { read: () => assert.fail(), send: () => assert.fail(), interrupt: () => assert.fail(), screen: () => assert.fail() },
    agents: [], isReachable: () => true, answers: async () => true, onChange: () => undefined, now: () => 0,
    listed: () => ({ session, turn: now.turn, status: { state: now.state, program: "claude", blockedKind: null, message: null } }) as Terminal,
    enterProof: () => {
      proofs.asked += 1;
      if (!now.isAtRest) return null;
      return () => {
        proofs.begun += 1;
        return answer.promise;
      };
    },
  });
  messages.created(session);
  const type = (keys: string) => [...keys].forEach((key) => messages.typed(session, key));
  const proves = async (value: boolean) => {
    answer.resolve(value);
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { messages, now, proofs, type, proves, held: () => messages.heldBecause(session) };
}

test("with only work in the background, an Enter releases the box only after its proof", async () => {
  for (const words of ["hello", "/model"]) {
    const { type, proves, held, messages } = box();
    type(`${words}\r`);
    messages.terminalsChanged();
    assert.equal(held(), "typedText", words);
    await proves(true);
    assert.equal(held(), null, words);
  }
});

test("the proof is asked only for an Enter, and looked for only when the box has text", () => {
  const { type, proofs } = box();
  type("\r");
  assert.deepEqual(proofs, { asked: 1, begun: 0 });
  type("hello");
  assert.deepEqual(proofs, { asked: 1, begun: 0 });
  type("\r");
  assert.deepEqual(proofs, { asked: 2, begun: 1 });
});

test("while hc says done, the turn that begins with the Enter releases the box, without a proof", () => {
  const { type, held, messages, now, proofs } = box();
  now.state = "done";
  type("hello\r");
  Object.assign(now, { state: "working", turn: 1 });
  messages.terminalsChanged();
  assert.deepEqual([held(), proofs.asked], [null, 0]);
});

test("without a proof the box stays held, also when the command ends after the Enter", async () => {
  const { type, proves, held, messages, now } = box();
  type("/model\r");
  now.state = "done";
  messages.terminalsChanged();
  now.state = "working";
  messages.terminalsChanged();
  await proves(false);
  assert.equal(held(), "typedText");
});

test("a key typed after the Enter keeps the box held, also with the proof", async () => {
  const { type, proves, held } = box();
  type("hello\rx");
  await proves(true);
  assert.equal(held(), "typedText");
});

test("while a turn runs, or when it isn't known, plain text leaves the box with its Enter", () => {
  const { type, held } = box(false);
  type("hello\r");
  assert.equal(held(), null);
});

const seenAs = (state: "working" | "blocked", isAtRest: boolean) => {
  const seen = seenIn(
    { team: "one", live: { stateOf: () => ({ kind: "starting" }) }, programs: new Map([["claude", { agent: {} } as TeamProgram]]), boxOf: () => ({ wasStopped: false, hasTypedText: false, uses: 0 }), isAtRest: () => isAtRest },
    { ...bot, agent: "claude" },
    { session: terminal, labels: {}, status: { state, program: "claude", blockedKind: null, message: null } } as unknown as Terminal,
  );
  return [seen?.status, seen?.isReady];
};

test("a bot is seen as stopped only while hc says working, also when its first text was typed in the terminal", () => {
  assert.deepEqual([seenAs("working", true), seenAs("working", false), seenAs("blocked", true)], [["done", true], ["working", false], ["blocked", false]]);
});
