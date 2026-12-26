import assert from "node:assert/strict";
import { setImmediate as turn } from "node:timers/promises";
import test from "node:test";
import { createClaude } from "../server/adapters/claude/agent.ts";
import { createClaudePermissions } from "../server/adapters/claude/permission.ts";
import type { AnsweredPart, Entry } from "../server/core/ports/conversations.ts";
import type { SentAnswer } from "../server/core/ports/question-answers.ts";
import type { Terminal } from "../server/core/ports/terminals.ts";
import type { Caller } from "../server/core/team/callers.ts";
import { createPermissions } from "../server/core/team/permissions.ts";
import type { PartAnswer } from "../server/core/team/question-answers.ts";
import { createQuestions } from "../server/core/team/questions.ts";

const hook = "exec '/t/bin/guild' permission";
const direct: Caller = { bot: 1, session: 7, isDirect: true };
const optionsOf = (...labels: readonly string[]) => labels.map((label) => ({ label, description: `about ${label}` }));
const color = { question: "Which color?", header: "Color", multiSelect: false, options: optionsOf("Red", "Blue") };
const fruits = { question: "Which fruits?", header: "Fruits", multiSelect: true, options: optionsOf("Apple", "Pear", "Fig") };
const requestOf = (tool: string, input: object, more: object = {}) => JSON.stringify({ session_id: "s", cwd: "/work/maple", hook_event_name: "PermissionRequest", tool_name: tool, tool_input: input, ...more });
const asks = (...questions: readonly object[]) => requestOf("AskUserQuestion", { questions });
const chose = (question: string, ...options: readonly string[]): PartAnswer => ({ question, options, text: null });
const wrote = (question: string, text: string, ...options: readonly string[]): PartAnswer => ({ question, options, text });
const saysColor = "answer: Which color? (Red · Blue)";
const saysFruits = "answer: Which fruits? (Apple · Pear · Fig)";
const withoutText = "input needed";

async function settled(): Promise<void> {
  for (let count = 0; count < 8; count += 1) await turn();
}

function world(isOn = { permissions: false, questions: true }) {
  let now = 1000;
  let changes = 0;
  let requests = 0;
  let session = 7;
  let fails = false;
  let isDatabaseBroken = false;
  let status: { state: string; blockedKind: string | null; message: string | null; at: number } = { state: "working", blockedKind: null, message: null, at: 900 };
  const written: Entry[] = [];
  const timers: { run: () => void; at: number }[] = [];
  const errors: unknown[] = [];
  const saved: SentAnswer[] = [];
  const steps: string[] = [];
  const address = { machine: null, terminal: "t1" };
  const terminal = () => {
    const { at, ...reported } = status;
    return { session: { address, createdAtMilliseconds: 10 }, isLive: true, command: createClaude(["claude"], hook).beginCommand("talk"), status: { ...reported, program: "claude-code" }, statusChangedAtMilliseconds: at } as unknown as Terminal;
  };
  const after = (milliseconds: number, run: () => void) => {
    const timer = { run, at: now + milliseconds };
    timers.push(timer);
    return () => void (timers.includes(timer) && timers.splice(timers.indexOf(timer), 1));
  };
  const common = {
    readers: new Map([["claude", createClaudePermissions(["claude"], hook)]]),
    sessions: { bot: () => {
      if (isDatabaseBroken) throw new Error("database disk image is malformed");
      return { agent: "claude", folder: "/work/maple", session: { id: session, terminal: { address, createdAtMilliseconds: 10 } } } as never;
    }, lastConversation: () => "talk" },
    listed: () => [terminal()],
    newRequest: () => `request-${(requests += 1)}`,
    now: () => now,
    after,
    onChange: () => void (changes += 1),
    onError: (error: unknown) => void errors.push(error),
  };
  const questions = createQuestions({
    ...common,
    isOn: isOn.questions,
    programs: new Map([["claude", { conversations: { readPage: async (_folder: string, _conversation: string, position: string | null) => (fails ? Promise.reject(new Error("no file")) : { entries: written.slice(Number(position ?? 0)), older: null, newer: String(written.length), hasNewer: false, startsAgain: false }) } }]]),
    store: {
      save: (answer) => {
        if (fails) throw new Error("the disk is full");
        steps.push("saved");
        saved.push(answer);
      },
    },
  });
  const permissions = createPermissions({ ...common, isOn: isOn.permissions, questions, terminals: { read: async () => terminal() } });
  const changed = async () => {
    permissions.terminalsChanged();
    questions.terminalsChanged();
    await settled();
  };
  const say = async (state: string, message: string | null = null, kind = "question") => {
    now += 10;
    status = { state, blockedKind: state === "blocked" ? kind : null, message, at: now };
    await changed();
  };
  const ask = async (input: string | null, by: Caller | null = direct) => {
    now += 10;
    const replies: unknown[] = [];
    const hangUp = permissions.ask(Promise.resolve(by), input, (reply) => {
      steps.push("sent");
      replies.push(reply);
    });
    await settled();
    return { replies, hangUp };
  };
  const pass = async (milliseconds: number) => {
    const end = now + milliseconds;
    for (let next = timers.toSorted((one, other) => one.at - other.at)[0]; next && next.at <= end; next = timers.toSorted((one, other) => one.at - other.at)[0]) {
      now = Math.max(now, next.at);
      timers.splice(timers.indexOf(next), 1);
      next.run();
      await settled();
    }
    now = end;
  };
  const view = () => questions.viewOf(1, session, "claude", terminal());
  return {
    questions, permissions, say, ask, pass, view, errors, saved, steps, changed,
    where: () => view().open?.answer.kind ?? null,
    answer: (given: readonly PartAnswer[], request = view().open?.request ?? "", input = questions.textOf(1, request)?.input ?? "") => questions.answer(1, request, input, given),
    write: (...parts: readonly AnsweredPart[]) => void written.push({ kind: "answered", id: "a", atMilliseconds: (now += 10), parts }),
    fail: (value: boolean) => void (fails = value),
    breakDatabase: (value: boolean) => void (isDatabaseBroken = value),
    endSession: () => void (session = 8),
    changes: () => changes,
    waits: () => timers.length,
  };
}

async function opened(input = asks(color), message = saysColor) {
  const place = world();
  const asked = await place.ask(input);
  await place.say("blocked", message);
  return { ...place, ...asked };
}

test("each kind of answer reaches the hook by the exact text of its question, saved before it leaves", async () => {
  const text = 'neither, <b>green</b>\nand "a, b"';
  const cases: readonly [readonly (typeof color)[], readonly PartAnswer[], Record<string, string>][] = [
    [[color], [chose("Which color?", "Blue")], { "Which color?": "Blue" }],
    [[fruits], [chose("Which fruits?", "Fig", "Apple")], { "Which fruits?": "Apple, Fig" }],
    [[color], [wrote("Which color?", text)], { "Which color?": text }],
    [[fruits], [wrote("Which fruits?", text, "Pear")], { "Which fruits?": `Pear, ${text}` }],
    [[color, fruits], [chose("Which fruits?", "Fig"), chose("Which color?", "Red")], { "Which color?": "Red", "Which fruits?": "Fig" }],
  ];
  for (const [parts, given, answers] of cases) {
    const input = asks(...parts);
    const place = await opened(input, withoutText);
    const { open, place: where } = place.view();
    assert.deepEqual([where, open?.parts, open?.answer], ["here", parts.length, { kind: "here" }]);
    assert.ok(!JSON.stringify(place.view()).includes("Which"));
    assert.deepEqual(place.questions.textOf(1, "request-1"), { request: "request-1", input, parts: parts.map(({ multiSelect, ...part }) => ({ ...part, acceptsSeveral: multiSelect })) });
    assert.deepEqual(place.answer(given), { kind: "sent" });
    assert.deepEqual([place.replies, place.steps, place.where()], [[{ answers }], ["saved", "sent"], "sent"]);
    assert.deepEqual(place.saved.map(({ request, bot, parts: own }) => [request, bot, own]), [["request-1", 1, Object.entries(answers).map(([question, answer]) => ({ question, answer }))]]);
  }
});

test("a part without an answer, or with something that isn't of its question, sends nothing", async () => {
  const good = [chose("Which color?", "Red"), chose("Which fruits?", "Fig")];
  const place = await opened(asks(color, fruits));
  const [one, other] = good as [PartAnswer, PartAnswer];
  const wrong: readonly (readonly PartAnswer[])[] = [
    [],
    [one],
    [one, one],
    [...good, chose("Which size?", "Large")],
    [one, chose("Which fruit?", "Fig")],
    [one, chose("Which fruits?")],
    [one, chose("Which fruits?", "Red")],
    [one, chose("Which fruits?", "fig")],
    [one, chose("Which fruits?", "Fig", "Fig")],
    [chose("Which color?", "Red", "Blue"), other],
    [wrote("Which color?", "green", "Red"), other],
    [wrote("Which color?", " \n"), other],
    [wrote("Which color?", "a\u001b[2J"), other],
    [wrote("Which color?", "\ud800"), other],
    [wrote("Which color?", "é".repeat(8193)), other],
  ];
  for (const given of wrong) assert.deepEqual(place.answer(given), { kind: "notAnAnswer" }, JSON.stringify(given).slice(0, 200));
  assert.deepEqual([place.replies, place.saved, place.where()], [[], [], "here"]);
  assert.deepEqual(place.answer(good), { kind: "sent" });
});

test("a second click, another input and another bot never send again", async () => {
  const place = await opened();
  assert.deepEqual(place.answer([chose("Which color?", "Red")], "request-1", `${asks(color)} `), { kind: "anotherInput" });
  assert.deepEqual(place.questions.answer(2, "request-1", asks(color), [chose("Which color?", "Red")]), { kind: "closed" });
  assert.equal(place.questions.textOf(2, "request-1"), null);
  place.answer([chose("Which color?", "Red")]);
  const first = { kind: "alreadyAnswered", from: "sent", answers: [{ question: "Which color?", answer: "Red" }] };
  assert.deepEqual(place.answer([chose("Which color?", "Blue")], "request-1", asks(color)), first);
  await place.say("working");
  place.write({ question: "Which color?", answer: "Red" });
  await place.pass(500);
  assert.deepEqual(place.answer([chose("Which color?", "Blue")], "request-1", asks(color)), { ...first, from: "page" });
  assert.deepEqual([place.replies.length, place.saved.length], [1, 1]);
});

test("an answer that can't be saved doesn't leave", async () => {
  const place = await opened();
  place.fail(true);
  assert.throws(() => place.answer([chose("Which color?", "Red")]), /disk is full/);
  assert.deepEqual([place.replies, place.where()], [[], "here"]);
});

test("only the conversation says that a question was answered, and where", async () => {
  const here = await opened();
  here.answer([chose("Which color?", "Red")]);
  await here.say("working");
  assert.deepEqual([here.where(), here.view().last], ["sent", null]);
  here.write({ question: "Which color?", answer: "Red" });
  await here.pass(1000);
  assert.deepEqual([here.where(), here.view().last?.how], [null, "answeredHere"]);

  const there = await opened();
  there.write({ question: "Which color?", answer: "Blue" });
  await there.say("working");
  assert.deepEqual([there.where(), there.view().last?.how, there.replies], [null, "answeredInTerminal", [null]]);
  assert.deepEqual(there.answer([chose("Which color?", "Red")], "request-1", asks(color)), { kind: "alreadyAnswered", from: "terminal", answers: [{ question: "Which color?", answer: "Blue" }] });

  // Both answered at the same time, and the terminal was the first.
  const both = await opened();
  both.answer([chose("Which color?", "Red")]);
  both.write({ question: "Which color?", answer: "Blue" });
  await both.say("working");
  await both.pass(250);
  assert.equal(both.view().last?.how, "answeredInTerminal");

  const old = world();
  old.write({ question: "Which color?", answer: "Red" });
  await old.ask(asks(color));
  await old.say("blocked", saysColor);
  assert.equal(old.where(), "here");
});

test("an answer that the terminal doesn't take stays as sent, and one that nobody confirms closes without a guess", async () => {
  const place = await opened();
  place.answer([chose("Which color?", "Red")]);
  await place.pass(60_000);
  assert.deepEqual([place.where(), place.view().last, place.waits()], ["sent", null, 0]);
  await place.say("idle");
  await place.pass(9000);
  assert.equal(place.where(), "sent");
  await place.pass(2000);
  assert.deepEqual([place.where(), place.view().last?.how], [null, "notKnown"]);
  assert.deepEqual(place.answer([chose("Which color?", "Red")], "request-1", asks(color)), { kind: "closed" });

  const unanswered = await opened();
  unanswered.write({ question: "Which color?", answer: null });
  await unanswered.say("working");
  assert.equal(unanswered.view().last?.how, "notKnown");
});

test("a question appears only while the terminal asks it", async () => {
  const place = world();
  const { replies } = await place.ask(asks(color));
  const late = () => place.questions.answer(1, "request-1", asks(color), [chose("Which color?", "Red")]);
  assert.deepEqual([place.view().open, place.questions.textOf(1, "request-1"), late()], [null, null, { kind: "closed" }]);
  for (const [message, kind, where] of [[saysColor, "permission", null], ["answer: Which size? (Small · Large)", "question", null], ["answer: Which color?! (Red · Blue)", "question", null], [saysFruits, "question", null], [withoutText, "question", "here"], [saysColor, "question", "here"]] as const) {
    await place.say("blocked", message, kind);
    assert.equal(place.where(), where, message);
  }
  assert.deepEqual(replies, []);
});

test("two questions of one turn have their own answers, in any order", async () => {
  for (const message of [saysFruits, withoutText]) {
    const place = world();
    const first = await place.ask(asks(color));
    const second = await place.ask(asks(fruits));
    await place.say("blocked", message);
    const [now, later] = message === saysFruits ? [second, first] : [first, second];
    const [given, answer] = message === saysFruits ? [chose("Which fruits?", "Fig"), { "Which fruits?": "Fig" }] : [chose("Which color?", "Red"), { "Which color?": "Red" }];
    assert.deepEqual(place.answer([given]), { kind: "sent" });
    assert.deepEqual([now.replies, later.replies], [[{ answers: answer }], []]);
    await place.say("blocked", message === saysFruits ? saysColor : withoutText);
    assert.equal(place.where(), "here");
    assert.deepEqual(place.answer([message === saysFruits ? chose("Which color?", "Blue") : chose("Which fruits?", "Pear")]), { kind: "sent" });
    assert.equal(later.replies.length, 1);
  }
});

test("an answered question makes room for the next one before hc says that it changed", async () => {
  const place = world();
  await place.ask(asks(color));
  const second = await place.ask(asks(fruits));
  await place.say("blocked", withoutText);
  place.answer([chose("Which color?", "Red")]);
  assert.equal(place.view().open?.request, "request-2");
  assert.deepEqual(place.answer([chose("Which fruits?", "Fig")]), { kind: "sent" });
  assert.deepEqual(second.replies, [{ answers: { "Which fruits?": "Fig" } }]);
});

test("a question that was refused doesn't take the answer of the same one asked again", async () => {
  for (const isHere of [true, false]) {
    const place = await opened();
    place.hangUp();
    await place.say("idle");
    await place.pass(4000);
    await place.ask(asks(color));
    await place.say("blocked", saysColor);
    assert.equal(place.view().open?.request, "request-2");
    if (isHere) place.answer([chose("Which color?", "Red")]);
    place.write({ question: "Which color?", answer: "Red" });
    const before = place.changes();
    await settled();
    await place.pass(500);
    assert.deepEqual([place.view().last?.request, place.view().last?.how], ["request-2", isHere ? "answeredHere" : "answeredInTerminal"]);
    assert.ok(place.changes() > before);
  }
});

test("a permission in front of a question doesn't end its wait", async () => {
  const place = world({ permissions: true, questions: true });
  const { replies } = await place.ask(asks(color));
  await place.ask(requestOf("Bash", { command: "touch a" }));
  await place.say("blocked", "approve Bash: touch a", "permission");
  await place.pass(60_000);
  assert.deepEqual([place.where(), place.permissions.viewOf(1, 7, "claude", null).open?.answer], [null, { kind: "here" }]);
  await place.say("blocked", saysColor);
  assert.deepEqual([place.where(), replies], ["here", []]);
});

test("a wait that ended leaves the question to the terminal, and a late answer chooses nothing", async () => {
  const place = await opened();
  place.hangUp();
  await settled();
  assert.equal(place.where(), "waitEnded");
  assert.deepEqual([place.answer([chose("Which color?", "Red")]), place.replies, place.saved], [{ kind: "closed" }, [], []]);
  place.write({ question: "Which color?", answer: "Red" });
  await place.say("working");
  assert.equal(place.view().last?.how, "answeredInTerminal");
});

test("a session that ended takes its questions with it", async () => {
  const place = await opened();
  place.endSession();
  await place.changed();
  assert.deepEqual([place.view().open, place.replies], [null, [null]]);
  assert.deepEqual(place.answer([chose("Which color?", "Red")], "request-1", asks(color)), { kind: "closed" });
});

test("a change of a terminal while the database can't be read answers nothing, and the next one follows the question", async () => {
  const { questions, breakDatabase, endSession, replies, errors, view } = await opened();
  endSession();
  breakDatabase(true);
  questions.terminalsChanged();
  assert.deepEqual([errors.map(String), replies], [["Error: database disk image is malformed"], []]);
  breakDatabase(false);
  questions.terminalsChanged();
  assert.deepEqual([errors.length, replies, view().open], [1, [null], null]);
});

test("the last look at an answer while the database can't be read answers nothing, and is tried again", async () => {
  const { say, pass, questions, breakDatabase, replies, errors } = await opened();
  await say("working");
  await pass(9000);
  breakDatabase(true);
  await pass(1000);
  const failed = errors.length;
  assert.ok(failed > 0);
  assert.deepEqual(replies, []);
  breakDatabase(false);
  await pass(30_000);
  assert.deepEqual([errors.length, replies, questions.viewOf(1, 7, "claude", null).last?.how], [failed, [null], "notKnown"]);
});

test("a conversation that can't be read confirms nothing", async () => {
  const place = await opened();
  place.answer([chose("Which color?", "Red")]);
  place.fail(true);
  await place.say("working");
  await place.pass(11_000);
  assert.equal(place.view().last?.how, "notKnown");
  assert.ok(place.errors.length > 0);
});

test("a question with something that the app doesn't know stays in the terminal", async () => {
  const cases: readonly [string, string, Caller?][] = [
    ["another field of the request", requestOf("AskUserQuestion", { questions: [color], answers: { "Which color?": "Red" } })],
    ["another field of the question", asks({ ...color, later: true })],
    ["a preview", asks({ ...color, options: color.options.map((option) => ({ ...option, preview: "x" })) })],
    ["no list", requestOf("AskUserQuestion", { questions: color })],
    ["no question", asks()],
    ["five questions", asks(...["a", "b", "c", "d", "e"].map((question) => ({ ...color, question })))],
    ["five options", asks({ ...color, options: optionsOf("a", "b", "c", "d", "e") })],
    ["one option", asks({ ...color, options: optionsOf("a") })],
    ["equal questions", asks(color, color)],
    ["equal options", asks({ ...color, options: optionsOf("Red", "Red") })],
    ["an empty question", asks({ ...color, question: " " })],
    ["no header", asks({ ...color, header: undefined })],
    ["no kind", asks({ ...color, multiSelect: undefined })],
    ["an option without a description", asks({ ...color, options: [{ label: "Red" }, { label: "Blue" }] })],
    ["a subagent", requestOf("AskUserQuestion", { questions: [color] }, { agent_id: "a1" })],
    ["another event", requestOf("AskUserQuestion", { questions: [color] }, { hook_event_name: "PreToolUse" })],
    ["too long", asks({ ...color, question: "é".repeat(33 * 1024) })],
    ["a program inside the bot", asks(color), { ...direct, isDirect: false }],
  ];
  for (const [name, input, caller] of cases) {
    const place = world();
    const { replies } = await place.ask(input, caller);
    await place.say("blocked", withoutText);
    assert.deepEqual([replies, place.view().open, place.questions.answer(1, "request-1", input, [chose("Which color?", "Red")])], [[null], null, { kind: "closed" }], name);
  }
});

test("with only the questions on, no other request gets an answer, whoever asks for it", async () => {
  const kinds: readonly (readonly [string, object])[] = [["Bash", { command: "touch a" }], ["Edit", { file_path: "x" }], ["Write", { file_path: "x" }], ["WebFetch", { url: "x" }], ["ExitPlanMode", { plan: "x" }], ["mcp__one__AskUserQuestion", { questions: [color] }], ["askuserquestion", { questions: [color] }], ["AskUserQuestion ", { questions: [color] }]];
  for (const [tool, input] of kinds) {
    const place = world();
    const { replies } = await place.ask(requestOf(tool, input));
    for (const kind of ["permission", "question"]) {
      await place.say("blocked", kind === "permission" ? "permission prompt" : withoutText, kind);
      assert.deepEqual([place.view().open, place.permissions.viewOf(1, 7, "claude", null)], [null, { place: "off", open: null, last: null }], tool);
      assert.equal(place.permissions.textOf(1, "request-1"), null);
      for (const decision of ["allow", "deny"] as const) assert.deepEqual(place.permissions.answer(1, "request-1", requestOf(tool, input), decision), { kind: "closed" }, tool);
      assert.deepEqual(place.questions.answer(1, "request-1", requestOf(tool, input), [chose("Which color?", "Red")]), { kind: "closed" }, tool);
    }
    assert.deepEqual([replies, place.saved], [[null], []], tool);
  }
  assert.deepEqual((await world().ask(null)).replies, [null]);
  assert.deepEqual((await world().ask(asks(color), null)).replies, [null]);
});

test("a yes to a permission can't close a question, and a question leaves an open permission alone", async () => {
  const place = world({ permissions: true, questions: true });
  await place.changed();
  const bash = await place.ask(requestOf("Bash", { command: "touch a" }));
  await place.say("blocked", "approve Bash: touch a", "permission");
  const question = await place.ask(asks(color));
  assert.deepEqual(place.permissions.answer(1, "request-2", asks(color), "allow"), { kind: "closed" });
  assert.deepEqual(place.permissions.answer(1, "request-1", requestOf("Bash", { command: "touch a" }), "allow"), { kind: "sent" });
  assert.deepEqual([bash.replies, question.replies], [["allow"], []]);
});

test("the hook of the questions is only for them, and one for all the permissions is enough for both", () => {
  const settingsOf = (matcher: object) => JSON.stringify({ hooks: { PermissionRequest: [{ ...matcher, hooks: [{ type: "command", command: hook, timeout: 3600 }] }] } });
  const only = createClaude(["claude"], hook, "questions").beginCommand("one");
  const all = createClaude(["claude"], hook, "all").resumeCommand("one");
  assert.deepEqual([only.slice(1, 3), all.slice(1, 3)], [["--settings", settingsOf({ matcher: "AskUserQuestion" })], ["--settings", settingsOf({})]]);
  assert.deepEqual(createClaude(["claude", "--settings", "x"], hook, "questions").beginCommand("one"), ["claude", "--settings", "x", "--session-id", "one"]);

  const { placeOf, questionPlaceOf } = createClaudePermissions(["claude"], hook);
  assert.deepEqual([null, only, all, ["claude"]].map((command) => [questionPlaceOf(command), placeOf(command)]), [["here", "here"], ["here", "afterReopening"], ["here", "here"], ["afterReopening", "afterReopening"]]);
  assert.equal(createClaudePermissions(["claude", "--settings=x"], hook).questionPlaceOf(null), "ownSettings");
  assert.deepEqual(world().questions.viewOf(1, 7, "droid", null), { place: "agentCannot", open: null, last: null });
});

test("with only the permissions on, a question stays in the terminal, and the page knows that the answers are off", async () => {
  const place = world({ permissions: true, questions: false });
  const { replies } = await place.ask(asks(color));
  await place.say("blocked", saysColor);
  assert.deepEqual([replies, place.view()], [[null], { place: "off", open: null, last: null }]);
  await place.say("working");
  const bash = await place.ask(requestOf("Bash", { command: "touch a" }));
  await place.say("blocked", "permission prompt", "permission");
  assert.deepEqual(place.permissions.answer(1, "request-1", requestOf("Bash", { command: "touch a" }), "allow"), { kind: "sent" });
  assert.deepEqual(bash.replies, ["allow"]);
});
