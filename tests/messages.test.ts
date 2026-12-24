import assert from "node:assert/strict";
import test from "node:test";
import { afterKeys, untouched } from "../server/core/messages/keys.ts";
import { createMessages } from "../server/core/messages/messages.ts";
import type { SendReport, Terminal } from "../server/core/ports/terminals.ts";

const agent = { name: "droid", returnsMessageAfterStop: "unknown" as const, startCommand: () => [], isProgramOf: ({ command }: Terminal) => command[0] === "droid", recognizes: () => false, titleOf: () => null };
const session = { address: { machine: "vm", terminal: "t1" }, createdAtMilliseconds: 5000 };
const idle: Terminal = {
  session, isLive: true, end: null, endsWithProgram: true, isProgramRunning: true, processId: 7, name: null, title: "", directory: "/", command: ["droid"], foregroundProgram: null, foregroundDirectory: null,
  labels: {}, hasReportedStatus: true, status: { state: "idle", program: "droid", blockedKind: null, message: null }, statusChangedAtMilliseconds: 1, turn: 1,
};
const inState = (state: "working" | "blocked" | "error" | "done" | "unknown"): Terminal => ({ ...idle, status: { state, program: "droid", blockedKind: null, message: null } });
const message = { id: "1", address: "vm/t1", createdAtMilliseconds: 5000, text: "Example" };

function world({ known = true } = {}) {
  const sent: { readonly text: string; readonly onlyIfIdle: boolean }[] = [];
  const interrupted: string[] = [];
  const now = { terminal: idle as Terminal | null, isReachable: true, answers: true, report: async (): Promise<SendReport> => ({ kind: "started" }), read: null as null | (() => Promise<Terminal | null>), interrupt: async () => {} };
  let changes = 0;
  const messages = createMessages({
    terminals: {
      read: () => now.read?.() ?? Promise.resolve(now.terminal),
      send: (_address, text, { onlyIfIdle }) => (sent.push({ text, onlyIfIdle }), now.report()),
      interrupt: ({ terminal }) => (interrupted.push(terminal), now.interrupt()),
    },
    agents: [agent],
    isReachable: () => now.isReachable,
    answers: async () => now.answers,
    onChange: () => void (changes += 1),
  });
  if (known) messages.created(session);
  let count = 0;
  const send = (changed: Partial<typeof message> = {}) => messages.send({ ...message, id: String((count += 1)), ...changed });
  return { messages, now, sent, interrupted, send, held: () => messages.heldBecause(session), changes: () => changes };
}

test("an idle agent gets the text only if still idle, and a finished turn gets it without that condition", async () => {
  const { send, sent, now } = world();
  assert.deepEqual(await send({ text: "a\r\nb" }), { kind: "sent" });
  now.terminal = inState("done");
  assert.deepEqual(await send(), { kind: "sent" });
  assert.deepEqual(sent, [{ text: "a\nb", onlyIfIdle: true }, { text: "Example", onlyIfIdle: false }]);
});

test("an agent that works, asks, failed or has no known state gets nothing, and the message waits", async () => {
  const { send, sent, now } = world();
  for (const terminal of [inState("working"), inState("blocked"), inState("error"), inState("unknown"), { ...idle, status: null }]) {
    now.terminal = terminal;
    assert.deepEqual(await send(), { kind: "waiting" });
  }
  assert.equal(sent.length, 0);
});

test("a shell, a kept terminal, a stopped program, another server, a lost machine and another terminal get nothing", async () => {
  const { send, sent, now } = world();
  const changed: readonly (Terminal | null)[] = [
    { ...idle, command: ["zsh"], foregroundProgram: "droid" }, { ...idle, endsWithProgram: false }, { ...idle, endsWithProgram: "unknown" }, { ...idle, isProgramRunning: false, processId: null },
    { ...idle, labels: { "guild.team": "other" } }, { ...idle, isLive: false }, { ...idle, session: { ...session, createdAtMilliseconds: 6000 } }, null,
  ];
  for (const terminal of changed) {
    now.terminal = terminal;
    assert.equal((await send()).kind, "refused");
  }
  now.terminal = idle;
  now.isReachable = false;
  assert.equal((await send()).kind, "refused");
  now.isReachable = true;
  now.read = () => Promise.reject(new Error("example"));
  assert.deepEqual(await send(), { kind: "refused", reason: "Herdr didn't answer. Nothing was typed." });
  assert.equal(sent.length, 0);
});

test("a workspace that doesn't answer gets no message and no Stop", async () => {
  const { messages, send, sent, now, interrupted } = world();
  now.answers = false;
  now.terminal = inState("working");
  assert.deepEqual(await send(), { kind: "refused", reason: "The workspace doesn't answer. Nothing was typed." });
  assert.equal((await messages.stop("vm/t1", 5000)).kind, "refused");
  assert.deepEqual([sent, interrupted], [[], []]);
});

test("a text with a control character never reaches the terminal", async () => {
  const { send, sent } = world();
  for (const text of ["a\u001b[201~b", "a\u001b[20\u001b[201~1~b", "a\rb", "a\u0003", " "]) assert.equal((await send({ text })).kind, "refused");
  assert.equal(sent.length, 0);
});

test("a double click sends once, and the same id is never typed again", async () => {
  const { messages, sent } = world();
  const answers = await Promise.all([messages.send(message), messages.send(message)]);
  assert.deepEqual([...answers, await messages.send(message)], [{ kind: "sent" }, { kind: "sent" }, { kind: "sent" }]);
  assert.equal((await messages.send({ ...message, text: "Other" })).kind, "refused");
  assert.equal(sent.length, 1);
});

test("a message that waits can be asked again with the same id, also when hc saw the agent start", async () => {
  const { messages, now, sent } = world();
  now.report = async () => ({ kind: "refused", reason: "notIdle" });
  assert.deepEqual(await messages.send(message), { kind: "waiting" });
  now.report = async () => ({ kind: "started" });
  assert.deepEqual(await messages.send(message), { kind: "sent" });
  assert.equal(sent.length, 2);
});

test("a message that waited doesn't go after the terminal was typed in or stopped", async () => {
  const { messages, now, sent, held } = world();
  const uses = [
    async () => ["/model", "\r"].forEach((keys) => messages.typed(session, keys)),
    async () => void (await messages.stop("vm/t1", 5000), messages.release("vm/t1", 5000)),
  ];
  for (const [index, use] of uses.entries()) {
    const waited = { ...message, id: String(index) };
    now.terminal = inState("working");
    assert.deepEqual(await messages.send(waited), { kind: "waiting" });
    await use();
    now.terminal = idle;
    assert.equal(held(), null);
    assert.equal((await messages.send(waited)).kind, "refused");
  }
  now.terminal = inState("working");
  await messages.send({ ...message, id: "quiet" });
  messages.typed(session, "\u001b[I");
  now.terminal = idle;
  assert.deepEqual([await messages.send({ ...message, id: "quiet" }), sent.length], [{ kind: "sent" }, 1]);
});

test("a key typed while the terminal is read, before a message waits, counts as use", async () => {
  const { messages, now, sent } = world();
  now.read = async () => (messages.typed(session, "\r"), inState("working"));
  assert.deepEqual(await messages.send(message), { kind: "waiting" });
  now.read = null;
  assert.equal((await messages.send(message)).kind, "refused");
  assert.equal(sent.length, 0);
});

test("only the last 1,000 messages are remembered", async () => {
  const { messages, sent } = world();
  for (let id = 0; id <= 1000; id += 1) await messages.send({ ...message, id: String(id) });
  await messages.send({ ...message, id: "1000" });
  assert.equal(sent.length, 1001);
  await messages.send({ ...message, id: "0" });
  assert.equal(sent.length, 1002);
});

test("two presses of Stop at once press once", async () => {
  const { messages, now, interrupted } = world();
  now.terminal = inState("working");
  const answers = await Promise.all([messages.stop("vm/t1", 5000), messages.stop("vm/t1", 5000)]);
  assert.deepEqual([answers.map(({ kind }) => kind), interrupted], [["pressed", "refused"], ["t1"]]);
  assert.equal((await messages.stop("vm/t1", 5000)).kind, "pressed");
});

test("while one message goes to a terminal, another one waits", async () => {
  const { send, now, sent } = world();
  const report = Promise.withResolvers<SendReport>();
  now.report = () => report.promise;
  const first = send();
  assert.deepEqual(await send(), { kind: "waiting" });
  report.resolve({ kind: "started" });
  assert.deepEqual([await first, sent.length], [{ kind: "sent" }, 1]);
});

test("a refusal of hc says why and holds nothing", async () => {
  const { send, now, held } = world();
  for (const reason of ["blocked", "finished", "terminalNotFound", "machineNotFound"] as const) {
    now.report = async () => ({ kind: "refused", reason });
    const outcome = await send();
    assert.ok(outcome.kind === "refused" && outcome.reason.endsWith("Nothing was typed."));
  }
  assert.equal(held(), null);
});

test("a send without proof holds the terminal until a person releases it", async () => {
  const { send, messages, now, sent, held } = world();
  for (const report of [async () => ({ kind: "unconfirmed" as const }), () => Promise.reject(new Error("example"))]) {
    now.report = report;
    assert.deepEqual(await send(), { kind: "unconfirmed" });
    assert.equal((await send()).kind, "refused");
    messages.typed(session, "\r");
    assert.equal(held(), "unconfirmedMessage");
    messages.release("vm/t1", 5000);
    assert.equal(held(), null);
  }
  assert.equal(sent.length, 2);
});

test("a terminal that this server didn't see start is held until a person releases it", async () => {
  const { send, messages, sent, held, changes } = world({ known: false });
  assert.equal(held(), "serverStarted");
  assert.equal((await send()).kind, "refused");
  messages.release("vm/t1", 5000);
  assert.deepEqual([held(), await send(), sent.length, changes()], [null, { kind: "sent" }, 1, 1]);
});

test("typed text holds until Enter, and a key that is typed while the terminal is read counts", async () => {
  const { send, messages, now, sent, held, changes } = world();
  messages.typed(session, "a");
  messages.typed(session, "b");
  assert.deepEqual([held(), changes()], ["typedText", 2]);
  messages.typed(session, "\r");
  assert.equal(held(), null);
  now.read = async () => (messages.typed(session, "a"), idle);
  assert.equal((await send()).kind, "refused");
  assert.equal(sent.length, 0);
});

const after = (...keys: readonly string[]) => keys.reduce((box, key) => afterKeys(box, key), untouched);

test("Esc and Ctrl+C hold the terminal, and Enter doesn't release a stop", () => {
  for (const key of ["\u001b", "\u0003"]) assert.equal(after(key, "\r").wasStopped, true);
  assert.equal(after("\u001b[I", "\u001b[O", "\u001b[<64;10;5M"), untouched);
  assert.equal(after("\u001b[A").hasTypedText, true);
  for (const newLine of [["a\\", "\r"], ["a", "\u001b\r"], ["a", "\n"], ["\u001b[200~a\r\u001b[201~"], ["\u001b[200~C:\\\u001b[201~", "\r"]]) assert.equal(after(...newLine).hasTypedText, true);
  assert.equal(after("a", "\r").hasTypedText, false);
});

test("what xterm.js answers by itself is not typed text", () => {
  const answers = ["\u001b]10;rgb:ffff/ffff/ffff\u001b\\", "\u001b]11;rgb:0000/0000/0000\u001b\\", "\u001b]12;rgb:ffff/ffff/ffff\u0007", "\u001b[?1;2c", "\u001b[>0;276;0c", "\u001b[0n", "\u001b[24;80R", "\u001b[?2004;1$y", "\u001b[8;24;80t", "\u001bP1$r0m\u001b\\", "\u001b[I"];
  answers.forEach((answer) => assert.equal(afterKeys(untouched, answer), untouched, JSON.stringify(answer)));
  for (const typed of ["\u001b[?1;2cls", "\u001b[1;5C", "\u001bOR", "\u001bb"]) assert.equal(afterKeys(untouched, typed).hasTypedText, true);
});

test("Stop presses only in a working or asking agent, and holds the terminal also when the answer is lost", async () => {
  const { messages, now, interrupted, held } = world();
  for (const terminal of [idle, inState("done"), { ...inState("working"), command: ["zsh"] }, { ...inState("working"), endsWithProgram: false as const }]) {
    now.terminal = terminal;
    assert.equal((await messages.stop("vm/t1", 5000)).kind, "refused");
  }
  assert.deepEqual([interrupted, held()], [[], null]);
  now.terminal = inState("blocked");
  assert.deepEqual(await messages.stop("vm/t1", 5000), { kind: "pressed" });
  now.terminal = inState("working");
  now.interrupt = () => Promise.reject(new Error("example"));
  assert.deepEqual(await messages.stop("vm/t1", 5000), { kind: "unconfirmed" });
  assert.deepEqual([interrupted, held()], [["t1", "t1"], "stopped"]);
});
