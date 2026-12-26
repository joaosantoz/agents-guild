import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { createClaude } from "../server/adapters/claude/agent.ts";
import { createDevin } from "../server/adapters/harnesses/devin/agent.ts";
import { createDroid } from "../server/adapters/harnesses/droid/agent.ts";
import type { Agent } from "../server/core/ports/agent.ts";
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

function world({ known = true, agents = [agent] }: { readonly known?: boolean; readonly agents?: readonly Agent[] } = {}) {
  const sent: { readonly text: string; readonly onlyIfIdle: boolean }[] = [];
  const interrupted: string[] = [];
  const now = { terminal: idle as Terminal | null, isReachable: true, answers: true, report: async (): Promise<SendReport> => ({ kind: "started" }), read: null as null | (() => Promise<Terminal | null>), screen: async () => "❯", screens: 0, interrupt: async () => {}, isListed: true, milliseconds: 0 };
  let changes = 0;
  const messages = createMessages({
    terminals: {
      read: () => now.read?.() ?? Promise.resolve(now.terminal),
      send: (_address, text, { onlyIfIdle }) => (sent.push({ text, onlyIfIdle }), now.report()),
      interrupt: ({ terminal }) => (interrupted.push(terminal), now.interrupt()),
      screen: () => ((now.screens += 1), now.screen()),
    },
    agents,
    isReachable: () => now.isReachable,
    answers: async () => now.answers,
    onChange: () => void (changes += 1),
    listed: () => (now.isListed ? now.terminal : null),
    now: () => now.milliseconds,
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

test("a text that begins with ! gets one space before it in Claude Code, and any other text is typed as it is", async () => {
  const same = ["Example", " !touch x", "\t!touch x", "\n!touch x", "a !b", "a\n!touch x", "/cost", "# note", "\uff01touch x"];
  const claude = world({ agents: [createDroid(["droid"]), createClaude(["claude"])] });
  claude.now.terminal = { ...idle, command: ["claude"] };
  for (const text of ["!touch x", "! touch x", "!touch x\nsecond", "!", ...same]) await claude.send({ text });
  assert.deepEqual(claude.sent.map(({ text }) => text), [" !touch x", " ! touch x", " !touch x\nsecond", " !", ...same]);
  for (const [name, other] of [["droid", createDroid(["droid"])], ["devin", createDevin(["devin"])]] as const) {
    const { now, send, sent } = world({ agents: [createClaude(["claude"]), other] });
    now.terminal = { ...idle, command: [name] };
    await send({ text: "!touch x" });
    assert.deepEqual(sent.map(({ text }) => text), ["!touch x"], name);
  }
});

test("a text that begins with ! gets the space when two agents start with the same program", async () => {
  const command = ["mise", "x", "--", "claude"];
  for (const agents of [[createDroid(["mise", "x", "--", "droid"]), createClaude(command)], [createClaude(command), createClaude([...command, "--model", "small"])]]) {
    const { now, send, sent } = world({ agents });
    now.terminal = { ...idle, command };
    await send({ text: "!touch x" });
    assert.deepEqual(sent.map(({ text }) => text), [" !touch x"]);
  }
});

test("a line that is only the path of an image goes between backticks in Claude Code, and any other line is typed as it is", async () => {
  const images = ["/a/one.png", "/a/b c/one.PNG", "/a/one.jpg", "/a/one.jpeg", "/a/one.gif", "/a/one.webp", "/a/one.png /a/two.png", "/a/notes.txt /a/one.png", "/a/one.png /a/notes.txt", "/a/notes.txt /a/one.png /a/notes.txt", '"/a/one.png"', "'/a/one.png'"];
  const same = ["see /a/one.png", "/a/one.png now", "/a/one.png and/or", "see /a/one.png /a/notes.txt", "/a/one.png.", "- /a/one.png", "`/a/one.png`", "a/one.png", "./one.png", "~/one.png", "file:///a/one.png", "/a/notes.txt", "/a/onepng", "/a/one.svg", "/cost", "/cost /a/one.png", "/some:review-it look at one.png"];
  const texts = [...images, ...same, "first\n/a/one.png\n\t /a/two.png  \n\nlast", "!ls\n/a/one.png", "/a/one\n.png"];
  const { now, send, sent } = world({ agents: [createClaude(["claude"])] });
  now.terminal = { ...idle, command: ["claude"] };
  for (const text of texts) await send({ text });
  assert.deepEqual(sent.map(({ text }) => text), [...images.map((line) => `\`${line}\``), ...same, "first\n`/a/one.png`\n\t `/a/two.png`  \n\nlast", " !ls\n`/a/one.png`", "/a/one\n.png"]);
  const other = world({ agents: [createDroid(["droid"])] });
  other.now.terminal = { ...idle, command: ["droid"] };
  await other.send({ text: "/a/one.png" });
  assert.deepEqual(other.sent.map(({ text }) => text), ["/a/one.png"]);
});

test("a message that begins with ! and is asked for twice is typed once", async () => {
  const { messages, now, sent } = world({ agents: [createClaude(["claude"])] });
  now.terminal = { ...idle, command: ["claude"] };
  const asked = { ...message, text: "!touch x" };
  assert.deepEqual([await messages.send(asked), await messages.send(asked)], [{ kind: "sent" }, { kind: "sent" }]);
  assert.equal(sent.length, 1);
  assert.equal((await messages.send({ ...asked, text: " !touch x" })).kind, "refused");
});

test("every text that the server sends to a terminal passes through the rule of its agent", () => {
  const folder = new URL("../server/", import.meta.url);
  const calls = readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".ts"))
    .flatMap((path) => [...readFileSync(new URL(path, folder), "utf8").matchAll(/\bterminals\s*\??\.send\b(.*)|["']send["'], ["']--json["'](.*)/g)].map(([call]) => ({ path, call })));
  assert.deepEqual(calls.map(({ path }) => path).toSorted(), ["adapters/hc/terminals.ts", "core/messages/messages.ts", "core/team/delivering.ts"]);
  const typed = calls.filter(({ path }) => path.startsWith("core/"));
  typed.forEach(({ path, call }) => assert.match(call, /^terminals\.send\(terminal\.session\.address, typedText\((?:possible|\[agent\]), text\), /, path));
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
  assert.deepEqual(await send(), { kind: "refused", reason: "The computer of this terminal doesn't answer. Nothing was typed." });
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
    async () => ["look", "\r"].forEach((keys) => messages.typed(session, keys)),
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

const withMenus = { ...agent, hasOpenMenu: (screen: string) => screen === "menu" };

test("a menu that the agent calls idle or done gets nothing, and after the answer the same text goes once", async () => {
  for (const state of ["idle", "done"] as const) {
    const { now, send, sent, held } = world({ agents: [withMenus] });
    now.terminal = state === "idle" ? idle : inState(state);
    now.screen = async () => "menu";
    assert.deepEqual(await send(), { kind: "refused", reason: "The agent has a menu open. Answer it in its terminal, and send the message again. Nothing was typed." });
    assert.deepEqual([sent.length, held()], [0, null]);
    now.screen = async () => "❯";
    assert.deepEqual(await send(), { kind: "sent" });
    assert.equal(sent.length, 1);
  }
});

test("a screen that is empty or can't be read gets nothing", async () => {
  const { now, send, sent } = world({ agents: [withMenus] });
  for (const screen of [async () => " \n ", async () => Promise.reject(new Error("SECRET"))]) {
    now.screen = screen;
    assert.deepEqual(await send(), { kind: "refused", reason: "The screen of this terminal is empty or couldn't be read, so a menu may be open. Look at it before you send again. Nothing was typed." });
  }
  assert.equal(sent.length, 0);
});

test("the screen is read only before a text can be typed, and only in an agent that knows its menus", async () => {
  const { now, send, sent } = world({ agents: [agent, withMenus] });
  now.terminal = inState("working");
  assert.deepEqual([await send(), now.screens], [{ kind: "waiting" }, 0]);
  const other = world();
  other.now.screen = async () => "menu";
  assert.deepEqual([await other.send(), other.now.screens, sent.length], [{ kind: "sent" }, 0, 0]);
  now.terminal = idle;
  now.screen = async () => "menu";
  assert.deepEqual([(await send()).kind, now.screens], ["refused", 1]);
});

test("a terminal of Droid or Devin isn't read when Claude Code is configured too, and gets the text", async () => {
  for (const [name, other] of [["droid", createDroid(["droid"])], ["devin", createDevin(["devin"])]] as const) {
    const { now, send, sent } = world({ agents: [createClaude(["claude"]), other] });
    now.screen = async () => "enter to confirm · esc to cancel";
    now.terminal = { ...idle, command: [name] };
    assert.deepEqual([await send(), now.screens, sent.length], [{ kind: "sent" }, 0, 1], name);
    now.terminal = { ...idle, command: ["claude"] };
    assert.deepEqual([(await send()).kind, now.screens, sent.length], ["refused", 1, 1], name);
  }
});

test("what changes while the screen is read stops the send", async () => {
  const changed: readonly (readonly [(place: ReturnType<typeof world>) => void, string])[] = [
    [({ messages }) => messages.typed(session, "\r"), "refused"],
    [({ messages }) => messages.typed(session, "a"), "refused"],
    [({ now }) => void (now.terminal = inState("blocked")), "waiting"],
    [({ now }) => void (now.terminal = null), "refused"],
  ];
  for (const [change, kind] of changed) {
    const place = world({ agents: [withMenus] });
    place.now.screen = async () => (change(place), "❯");
    assert.deepEqual([(await place.send()).kind, place.sent.length], [kind, 0]);
  }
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

test("typed text holds until its turn begins, and a key that is typed while the terminal is read counts", async () => {
  const { send, messages, now, sent, held, changes } = world();
  messages.typed(session, "a");
  messages.typed(session, "b");
  assert.deepEqual([held(), changes()], ["typedText", 2]);
  messages.typed(session, "\r");
  now.terminal = inState("working");
  messages.terminalsChanged();
  assert.equal(held(), null);
  now.terminal = idle;
  now.read = async () => (messages.typed(session, "a"), idle);
  assert.equal((await send()).kind, "refused");
  assert.equal(sent.length, 0);
});

const after = (...keys: readonly string[]) => keys.reduce((box, key) => afterKeys(box, key, "working"), untouched);

test("Esc and Ctrl+C hold the terminal, and Enter doesn't release a stop", () => {
  for (const key of ["\u001b", "\u0003"]) assert.equal(after(key, "\r").wasStopped, true);
  assert.equal(after("\u001b[I", "\u001b[O", "\u001b[<64;10;5M"), untouched);
  assert.equal(after("\u001b[A").hasTypedText, true);
  for (const newLine of [["a\\", "\r"], ["a", "\u001b\r"], ["a", "\n"], ["\u001b[200~a\r\u001b[201~"], ["\u001b[200~C:\\\u001b[201~", "\r"]]) assert.equal(after(...newLine).hasTypedText, true);
  assert.equal(after("a", "\r").hasTypedText, false);
});

test("what xterm.js answers by itself is not typed text", () => {
  const answers = ["\u001b]10;rgb:ffff/ffff/ffff\u001b\\", "\u001b]11;rgb:0000/0000/0000\u001b\\", "\u001b]12;rgb:ffff/ffff/ffff\u0007", "\u001b[?1;2c", "\u001b[>0;276;0c", "\u001b[0n", "\u001b[24;80R", "\u001b[?2004;1$y", "\u001b[8;24;80t", "\u001bP1$r0m\u001b\\", "\u001b[I"];
  answers.forEach((answer) => assert.equal(afterKeys(untouched, answer, "stopped"), untouched, JSON.stringify(answer)));
  for (const typed of ["\u001b[?1;2cls", "\u001b[1;5C", "\u001bOR", "\u001bb"]) assert.equal(afterKeys(untouched, typed, "stopped").hasTypedText, true);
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

const down = "\u001b[B";
const paste = (text: string) => `\u001b[200~${text}\u001b[201~`;
type Step = string | { readonly state?: "idle" | "working" | "done" | "blocked" | "error" | "unknown"; readonly turn?: number; readonly wait?: number; readonly isListed?: boolean; readonly isReachable?: boolean };
const works: Step = { state: "working" };
const ends: Step = { state: "done", turn: 2 };
const asks: Step = { state: "blocked" };
const stops: Step = { state: "idle" };

function play(steps: readonly Step[]) {
  const made = world();
  for (const step of steps) {
    if (typeof step === "string") made.messages.typed(session, step);
    if (typeof step === "string") continue;
    const { state, turn, wait = 0, ...rest } = step;
    made.now.milliseconds += wait;
    Object.assign(made.now, rest);
    const terminal = made.now.terminal ?? idle;
    made.now.terminal = { ...terminal, turn: turn ?? terminal.turn, status: state === undefined ? terminal.status : { state, program: "droid", blockedKind: null, message: null } };
    made.messages.terminalsChanged();
  }
  return made;
}

const free: Readonly<Record<string, readonly Step[]>> = {
  "text and Enter begin a turn": [..."look", "\r", works],
  "a turn so short that only its number is seen": [..."look", "\r", ends],
  "a turn after an error": [{ state: "error" }, ..."look", "\r", works],
  "a turn that begins at the limit": [..."look", "\r", { ...works, wait: 2000 }],
  "a command that begins a turn": [..."!ls", "\r", works],
  "a second Enter before the turn is seen": [..."look", "\r", "\r", works],
  "Enter in an empty box": ["\r"],
  "Enter in an empty box, and then a text that begins a turn": ["\r", ..."look", "\r", works],
  "Enter in an empty box, and then plain text while the agent works": ["\r", works, ..."look", "\r"],
  "Enter in an empty box while the agent works, and then plain text": [works, "\r", ..."look", "\r"],
  "/model, and later a text that begins a turn": [..."/model", "\r", { wait: 9000 }, ..."look", "\r", works],
  "a text sent more than 2 s after /clear": [..."/clear", "\r", { wait: 2001 }, ..."look", "\r", works, ends],
  "plain text while the agent works": [works, ..."look at a/b, is it 1 of 2?", "\r"],
  "pasted text while the agent works": [works, paste("one\r\n\ttwo"), "\r"],
  "accents and emoji while the agent works": [works, "é", "🙂", "\r"],
  "two texts while the agent works": [works, ..."one", "\r", ..."two", "\r"],
  "a digit answers a question": [asks, "1"],
  "arrows, Tab, space and Enter answer a question": [asks, down, `${down}\u001bOA`, "\t", " ", "\r"],
  "an arrow alone during a question": [asks, down],
  "Tab alone during a question": [asks, "\t"],
  "space alone during a question": [asks, " "],
  "two questions in a row, without a change of state": [asks, "1", down, "\r", "2"],
  "a written answer": [asks, ..."no 1", "\r"],
  "text right after the digit, sent while the agent works": [asks, "1", ..."ok", works, "\r"],
  "text right after the digit, which begins a turn": [asks, "1", ..."ok", stops, "\r", works],
};
const held: Readonly<Record<string, readonly Step[]>> = {
  "text without Enter": [..."look", works, ends],
  "/model opens a menu": [..."/model", "\r", { wait: 9000 }],
  "/model, and Enter chooses an option": [..."/model", "\r", { wait: 500 }, down, "\r", { wait: 9000 }],
  "a turn that begins too late": [..."look", "\r", { ...works, wait: 2001 }],
  "a turn that begins too late, seen by the next key": [..."/model", "\r", { wait: 2001 }, works, "\r"],
  "plain text after an Enter without a turn": [..."look", "\r", { wait: 9000 }, works, ..."more", "\r"],
  "a paste with a control character": [works, paste("a\u0007b"), "\r"],
  "text typed after Enter, before the turn is seen": [..."look", "\r", "x", works],
  "a menu opened before the turn of the earlier text is seen": [..."look", "\r", ..."/model", "\r", works, ends],
  "a text sent less than 2 s after /clear": [..."/clear", "\r", { wait: 1000 }, ..."look", "\r", works, ends],
  "/model while the agent works": [works, ..."/model", "\r", ends],
  "/model while the agent works, and a message that waited in the agent begins a turn": [works, ..."/model", "\r", ends, works, { state: "done", turn: 3 }],
  "plain text after /model": [works, ..."/model", "\r", ..."look", "\r", ends],
  "plain text after /model opened with the agent stopped": [..."/model", "\r", { wait: 9000 }, works, ..."look", "\r"],
  "spaces before a command": [works, "  ", ..."/model", "\r"],
  "a pasted command": [works, paste(" /model"), "\r"],
  "a paste that arrives in two parts": [works, "\u001b[200~one", "two\u001b[201~", "\r"],
  ...Object.fromEntries(["!ls", "#note", "?", "see @REA", paste("see @REA")].map((text) => [`${JSON.stringify(text)} while the agent works`, [works, ...(text.length > 12 ? [text] : text), "\r"]])),
  ...Object.fromEntries([down, "\t", "\u007f", "\u0012", "\u001bb"].map((key) => [`text with the key ${JSON.stringify(key)} while the agent works`, [works, "a", key, "b", "\r"]])),
  "a line broken with a backslash": [works, "a\\", "\r"],
  "a broken line at the end of a paste in two parts": ["\u001b[200~one", "two\\\u001b[201~", "\r", works],
  "Enter without the list of hc": [..."look", { isListed: false }, "\r", { isListed: true }, works],
  "Enter while the workspace isn't connected": [works, ..."look", { isReachable: false }, "\r"],
  "Enter with a state that hc doesn't know": [..."look", { state: "unknown" }, "\r", works],
  "an answer without the list of hc leaves the draft": [..."look", asks, { isListed: false }, "\r", { isListed: true }, stops],
  "a draft from before the question, after a digit": ["d", asks, "1", works],
  "a draft from before the question, after a written answer": ["d", asks, ..."no", "\r", works],
  "a written answer without Enter": [asks, ..."no", works],
  "a broken line in the answer": [asks, "no\\", "\r"],
  "a pasted digit during a question": [asks, paste("1")],
  "two digits together during a question": [asks, "12"],
  "text right after the digit": [asks, "1", ..."ok", stops],
  "a command right after the digit": [asks, "1", ..."/mo", works, ..."del", "\r"],
  "that text with a broken line": [asks, "1", "ok\\", stops, "\r", works],
  "a digit after the question": [asks, "1", stops, "1"],
};

Object.entries(free).forEach(([name, steps]) =>
  test(`the box works after: ${name}`, async () => {
    const { messages, now, send, sent } = play(steps);
    assert.equal(messages.heldBecause(session), null);
    now.terminal = idle;
    assert.deepEqual([await send(), sent.length], [{ kind: "sent" }, 1]);
  }));

Object.entries(held).forEach(([name, steps]) =>
  test(`the box is held after: ${name}`, async () => {
    const { messages, now, send, sent } = play(steps);
    Object.assign(now, { isReachable: true, isListed: true, terminal: { ...idle, turn: 9 } });
    assert.deepEqual([await send(), sent.length], [{ kind: "refused", reason: "The terminal may have typed text or an open menu. Nothing was typed." }, 0]);
    messages.release("vm/t1", 5000);
    messages.terminalsChanged();
    assert.deepEqual([await send(), sent.length], [{ kind: "sent" }, 1]);
  }));

test("a message that waited in the page isn't typed in a menu, and a turn releases no Stop", async () => {
  const { messages, now, sent } = play([works]);
  assert.deepEqual(await messages.send(message), { kind: "waiting" });
  [..."/model", "\r"].forEach((key) => messages.typed(session, key));
  now.terminal = idle;
  assert.equal((await messages.send(message)).kind, "refused");
  assert.equal(sent.length, 0);
  for (const stop of ["\u001b", "\u0003"]) assert.equal(play([..."look", stop, "\r", works]).held(), "stopped");
});

test("the box is empty forgets an Enter that waited for its turn", () => {
  const { messages, now, held: heldNow } = play([..."look", "\r"]);
  messages.release("vm/t1", 5000);
  [..."more", "\r"].forEach((key) => messages.typed(session, key));
  now.terminal = inState("working");
  messages.terminalsChanged();
  assert.equal(heldNow(), null);
});

test("a key looks at the list of hc before it counts, even if the change wasn't told yet", () => {
  const { messages, now, held: heldNow } = play([..."look", "\r"]);
  now.terminal = inState("working");
  [..."more", "\r"].forEach((key) => messages.typed(session, key));
  assert.equal(heldNow(), null);
});
