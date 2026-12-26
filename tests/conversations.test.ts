import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import files from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { limitOf } from "../server/adapters/claude/refusals.ts";
import { receivedIn } from "../server/core/team/received.ts";
import { textToSend } from "../server/core/team/text.ts";
import { turnOf } from "../server/core/team/turn.ts";
import { claude, claudeLine, devin, droid, droidLine, entriesOf, filesOf, fixture, header, type Line, short, since, text, time, world } from "./conversation-kinds.ts";

[claude, droid].forEach((kind) => {
  test(`${kind.name}: a quote in a newer conversation isn't the message, and a copy of the conversation goes on in the newest file`, async (context) => {
    const { write, conversations, folder } = world(context, kind);
    const find = async () => (await conversations.find(folder, "one", since))?.conversation;
    const message = [kind.received(header("one"), time(5)), ...kind.reply("answer")];
    write("first", message, time(10));
    write("second", [kind.received("hello", time(20)), kind.received(`why? ${header("one")}`, time(30))], time(30));
    assert.equal(await find(), "first");
    write("copy", [...message, kind.received("go on", time(40)), kind.received(`why? ${header("one")}`, time(41))], time(41));
    assert.equal(await find(), "copy");
    const found = await conversations.find(folder, "one", since);
    assert.equal(found?.arrivedAtMilliseconds, since + 5000);
    assert.equal(short((await conversations.read(folder, "copy", found.position)).entries)[1], "reply answer");
  });
});

const five = (resetsAt: unknown) => ({ resetsAt, rateLimitType: "five_hour" });
const account = (untilMilliseconds: number | null) => ({ of: "account", model: null, untilMilliseconds }) as const;

[claude, droid, devin].forEach((kind) => {
  test(`${kind.name}: only the header in a text that the agent received is a proof`, async (context) => {
    const { write, conversations, folder } = world(context, kind);
    for (const line of [kind.toolResult(header("one")), ...kind.reply(header("one")), kind.received("one"), kind.received(`&lt;guild id="one"`), kind.received(header("one-more"))]) {
      write("one", [line]);
      assert.equal(await conversations.find(folder, "one", since), null, JSON.stringify(line));
    }
    write("one", [kind.received(`other text\n${header("one")}`)]);
    assert.equal((await conversations.find(folder, "one", since))?.conversation, "one");
  });

  test(`${kind.name}: the position found begins with the message`, async (context) => {
    const { write, conversations, folder } = world(context, kind);
    write("one", [kind.received("é older"), ...kind.reply("older"), kind.received(header("one")), ...kind.reply("answer")]);
    const found = await conversations.find(folder, "one", since);
    assert.ok(found);
    assert.deepEqual(short((await conversations.read(folder, found.conversation, found.position)).entries), [`received ${header("one")}`, "reply answer", "ended complete"]);
  });

  test(`${kind.name}: the mark chooses the conversation, and the last one written wins`, async (context) => {
    const { write, conversations, folder } = world(context, kind);
    const find = async () => (await conversations.find(folder, "one", since))?.conversation;
    write("older", [kind.received(header("one"))], time(10));
    write("newer", [kind.received(header("two"))], time(20));
    assert.equal(await find(), "older");
    write("newer", [kind.received(header("one"))], time(20));
    assert.equal(await find(), "newer");
    assert.equal(await conversations.find(folder, "one", since + 21_000), null);
  });

  test(`${kind.name}: a quote of the header after the message isn't the message`, async (context) => {
    const { write, conversations, folder } = world(context, kind);
    write("one", [kind.received("older"), kind.received(header("one")), ...kind.reply("answer"), kind.received(`explain ${header("one")}`), ...kind.reply("explained")]);
    const found = await conversations.find(folder, "one", since);
    assert.ok(found);
    const { entries } = await conversations.read(folder, "one", found.position);
    assert.deepEqual(short(entries).slice(0, 2), [`received ${header("one")}`, "reply answer"]);
    assert.deepEqual(turnOf(entries, "one"), { kind: "finished", answer: "answer" });
  });

  test(`${kind.name}: a line longer than one reading arrives whole, and the reading goes on`, async (context) => {
    const { write, conversations, folder } = world(context, kind);
    const long = "é".repeat(5 * 1024 * 1024);
    write("one", [kind.received("first"), kind.received(long), kind.received("last")]);
    const first = await conversations.read(folder, "one", null);
    assert.deepEqual([short(first.entries), first.hasMore], [["received first"], true]);
    const second = await conversations.read(folder, "one", first.position);
    assert.deepEqual([second.entries.map((entry) => entry.kind === "received" && entry.text === long), second.hasMore], [[true], true]);
    const third = await conversations.read(folder, "one", second.position);
    assert.deepEqual([short(third.entries), third.hasMore], [["received last"], false]);
  });

  test(`${kind.name}: a long message is kept, also when it quotes the format of a tool`, async (context) => {
    const { write, conversations, folder } = world(context, kind);
    const message = `${header("one")}${"x".repeat(100_000)}"type":"tool_result"`;
    write("one", [kind.toolResult("x".repeat(100_000)), kind.received(message)]);
    assert.deepEqual(short((await conversations.read(folder, "one", null)).entries), [`received ${message}`]);
  });

  test(`${kind.name}: a folder reached by a link is the real one`, async (context) => {
    const { write, conversations, folder, home } = world(context, kind);
    write("one", [kind.received(header("one"))]);
    symlinkSync(folder, `${home}/link`);
    assert.equal((await conversations.find(`${home}/link`, "one", since))?.conversation, "one");
  });
});

[claude, droid].forEach((kind) => {
  test(`${kind.name}: a recorded conversation gives its entries in order, with their times`, async (context) => {
    const { pathOf, conversations, folder } = filesOf(context, kind);
    writeFileSync(pathOf("one"), fixture(kind.fixture));
    const { entries: all, startsAgain, hasMore } = await conversations.read(folder, "one", null);
    const entries = all.filter((entry) => entry.kind !== "work");
    assert.deepEqual(short(entries), [`received ${header("one")}`, "step Create a test file", "reply Hello", "ended complete", `received ${header("two")}`, "ended interrupted"]);
    assert.deepEqual(entries.map(({ atMilliseconds }) => (atMilliseconds - since) / 1000), [3, 4, 6, 6, 7, 8].map((second, index) => (kind === droid && index === 5 ? 7 : second)));
    assert.equal(new Set(entries.map(({ id }) => id)).size, entries.length);
    assert.deepEqual([startsAgain, hasMore], [false, false]);
    assert.deepEqual(turnOf(entries, "one"), { kind: "finished", answer: "Hello" });
    assert.deepEqual(turnOf(entries, "two"), { kind: "stopped" });
  });

  test(`${kind.name}: a line cut in the middle of an accent appears once, when it is complete`, async (context) => {
    const { pathOf, conversations, folder } = filesOf(context, kind);
    const bytes = Buffer.from(`${JSON.stringify(kind.received("é"))}\n`);
    const cut = bytes.indexOf("é") + 1;
    writeFileSync(pathOf("one"), Buffer.concat([bytes, bytes.subarray(0, cut)]));
    const first = await conversations.read(folder, "one", null);
    assert.deepEqual([short(first.entries), first.hasMore], [["received é"], false]);
    assert.deepEqual((await conversations.read(folder, "one", first.position)).entries, []);
    writeFileSync(pathOf("two"), Buffer.concat([bytes, Buffer.from(JSON.stringify(kind.received(header("two"))))]));
    assert.equal(await conversations.find(folder, "two", since), null);
    appendFileSync(pathOf("one"), bytes.subarray(cut));
    const second = await conversations.read(folder, "one", first.position);
    assert.deepEqual([short(second.entries), second.startsAgain], [["received é"], false]);
    assert.deepEqual((await conversations.read(folder, "one", second.position)).entries, []);
  });

  test(`${kind.name}: a file that became smaller, or that changed, is read from the start`, async (context) => {
    const { pathOf, write, conversations, folder } = filesOf(context, kind);
    write("one", [kind.received("one"), kind.received("two")]);
    const { position } = await conversations.read(folder, "one", null);
    truncateSync(pathOf("one"), statSync(pathOf("one")).size / 2);
    const smaller = await conversations.read(folder, "one", position);
    assert.deepEqual([short(smaller.entries), smaller.startsAgain], [["received one"], true]);
    write("one", [kind.received("another one, which is longer than both"), kind.received("two"), kind.received("three")]);
    const changed = await conversations.read(folder, "one", position);
    assert.deepEqual([changed.entries.length, changed.startsAgain], [3, true]);
  });

  test(`${kind.name}: lines without a time, or out of order, don't end the search`, async (context) => {
    const { write, conversations, folder } = filesOf(context, kind);
    const older = Array.from({ length: 3000 }, () => kind.received("x".repeat(1000), "2020-01-01T00:00:00.000Z"));
    write("one", [kind.received(header("one"), null), ...older, { type: "new" }, kind.received("last", "not a time")]);
    assert.ok((await conversations.find(folder, "one", since))?.position.startsWith("0:"));
  });

  test(`${kind.name}: a folder without conversations has none, and a file that can't be read is an error`, async (context) => {
    const { write, pathOf, conversations, folder, home } = filesOf(context, kind);
    assert.equal(await conversations.find(`${home}/other`, "one", since), null);
    assert.equal(await conversations.find(folder, "one", since), null);
    await assert.rejects(conversations.read(folder, "one", null), { code: "ENOENT" });
    write("one", [kind.received(header("one"))]);
    await assert.rejects(conversations.read(folder, "../one", null), /name/);
    await assert.rejects(conversations.read(folder, "one", "5"), /position/);
    if (process.getuid?.() === 0) return;
    chmodSync(pathOf("one"), 0);
    await assert.rejects(conversations.read(folder, "one", null), { code: "EACCES" });
    await assert.rejects(conversations.find(folder, "one", since), { code: "EACCES" });
    chmodSync(pathOf("one"), 0o600);
    assert.ok(await conversations.find(folder, "one", since));
  });

  for (const wrong of ["0001-01-01T00:00:00Z", "1969-12-31T23:59:59.999Z", "soon"]) {
    test(`${kind.name}: the reading and the search go on after a line with the time ${wrong}`, async (context) => {
      const { write, pathOf, conversations, folder } = filesOf(context, kind);
      write("one", [...kind.reply("before"), kind.received(header("one"), wrong)]);
      const found = await conversations.find(folder, "one", since);
      const again = await conversations.read(folder, "one", found?.position ?? assert.fail());
      assert.deepEqual([short(again.entries), again.entries[0]?.atMilliseconds], [[`received ${header("one")}`], 0]);
      const { entries, position } = await conversations.read(folder, "one", null);
      assert.equal(entries.at(-1)?.atMilliseconds, since + 5000, "the time of the line before");
      appendFileSync(pathOf("one"), `${JSON.stringify(kind.received("later"))}\n`);
      assert.deepEqual(short((await conversations.read(folder, "one", position)).entries), ["received later"]);
    });
  }

  for (const wrong of ["link without a target", "folder", "file that disappears during the search"] as const) {
    test(`${kind.name}: a ${wrong} beside the right file doesn't stop the search`, async (context) => {
      const { write, pathOf, conversations, folder, home } = filesOf(context, kind);
      write("one", [kind.received(header("one"))]);
      if (wrong === "link without a target") symlinkSync(`${home}/nothing`, pathOf("wrong"));
      if (wrong === "folder") mkdirSync(pathOf("wrong"));
      if (wrong === "file that disappears during the search") {
        const { readdir } = files;
        context.after(() => {
          files.readdir = readdir;
          syncBuiltinESMExports();
        });
        files.readdir = (async (...given: Parameters<typeof readdir>) => {
          write("wrong", [kind.received(header("one"))]);
          const names = await readdir(...given);
          rmSync(pathOf("wrong"));
          return names;
        }) as typeof readdir;
        syncBuiltinESMExports();
      }
      assert.equal((await conversations.find(folder, "one", since))?.conversation, "one");
      assert.equal((await conversations.findReceipt?.(folder, "none", since)) ?? null, null);
    });
  }

  test(`${kind.name}: lines that can't be understood are left out, and nothing is written`, async (context) => {
    const { write, pathOf, conversations, folder } = filesOf(context, kind);
    write("one", [{ type: "new" }, kind.received(header("one"))]);
    appendFileSync(pathOf("one"), `not JSON\nnull\n[]\n\0\0\n{"type":"message"}\n{"type":"user"}\n{"type":"assistant"}\n`);
    chmodSync(pathOf("one"), 0o400);
    const before = [readFileSync(pathOf("one")), statSync(pathOf("one")).mtimeMs];
    assert.equal((await conversations.read(folder, "one", null)).entries.length, 1);
    assert.ok(await conversations.find(folder, "one", since));
    assert.deepEqual([readFileSync(pathOf("one")), statSync(pathOf("one")).mtimeMs], before);
  });
});

test("Claude Code: each stop_reason ends the turn, or doesn't", async (context) => {
  const cases: readonly (readonly [string | null, string | null, string | null])[] = [
    ["end_turn", "complete", null], ["stop_sequence", "complete", null], ["tool_use", null, null], ["pause_turn", null, null], [null, null, null],
    ["max_tokens", "failed", "max_tokens"], ["refusal", "failed", "refusal"], ["new_reason", "failed", "new_reason"],
  ];
  for (const [reason, how, why] of cases) {
    const entries = await entriesOf(context, claude, [claudeLine("assistant", { content: text("Hello"), stop_reason: reason })]);
    assert.equal(entries[0]?.kind, "reply");
    assert.deepEqual(entries.slice(1), how === null ? [] : [{ kind: "ended", id: "u/end", atMilliseconds: since + 5000, how, reason: why, isTemporary: false }], String(reason));
  }
});

test("Claude Code: an error of the API says if it is temporary, from its status", async (context) => {
  const cases = [[429, true], [401, true], [403, true], [408, true], [500, true], [529, true], [400, false], [404, false], [undefined, "unknown"], ["429", "unknown"]] as const;
  for (const [status, isTemporary] of cases) {
    for (const reason of ["stop_sequence", "refusal"]) {
      const line = claudeLine("assistant", { content: text("API Error"), stop_reason: reason }, { isApiErrorMessage: true, apiErrorStatus: status, apiErrorIsTransient: false });
      assert.deepEqual(await entriesOf(context, claude, [line]), [{ kind: "ended", id: "u/end", atMilliseconds: since + 5000, how: "failed", reason: "API Error", isTemporary }], String(status));
    }
  }
});

test("Claude Code: an error of the API without a status is told apart by its name, and a status comes first", async (context) => {
  const cases = [["max_output_tokens", undefined, false], ["invalid_request", undefined, false], ["server_error", undefined, true], ["new_error", undefined, "unknown"], [undefined, undefined, "unknown"], ["invalid_request", 429, true], ["server_error", 400, false]] as const;
  for (const [error, status, isTemporary] of cases) {
    const line = claudeLine("assistant", { content: text("API Error"), stop_reason: "stop_sequence" }, { isApiErrorMessage: true, error, apiErrorStatus: status });
    const [ending] = await entriesOf(context, claude, [line]);
    assert.equal(ending?.kind === "ended" && ending.isTemporary, isTemporary, `${error} ${status}`);
  }
});

test("Claude Code: a limit of the plan says of what it is and when it ends, and a time that can't be right is no time", async (context) => {
  const at = since + 5000;
  const hours = (count: number) => (at + count * 3_600_000) / 1000;
  const cases: readonly [object, object | undefined, ReturnType<typeof limitOf>][] = [
    [five(hours(3)), { limit_kind: "session" }, account(at + 3 * 3_600_000)],
    [{ resetsAt: hours(72), rateLimitType: "seven_day" }, { limit_kind: "weekly" }, account(at + 72 * 3_600_000)],
    [{ resetsAt: hours(72), rateLimitType: "seven_day_opus" }, { limit_kind: "model", limit_model: "Opus" }, { of: "model", model: "Opus", untilMilliseconds: at + 72 * 3_600_000 }],
    [five(hours(3)), { limit_kind: "model" }, { of: "model", model: null, untilMilliseconds: at + 3 * 3_600_000 }],
    [five(undefined), { limit_kind: "session" }, account(null)],
    [five(String(hours(3))), undefined, account(null)],
    [five(NaN), undefined, account(null)],
    [five(hours(0)), undefined, account(null)],
    [five(hours(-1)), undefined, account(null)],
    [five(hours(7)), undefined, account(null)],
    [{ resetsAt: hours(200), rateLimitType: "seven_day" }, undefined, account(null)],
    [{ resetsAt: hours(3), rateLimitType: "new_type" }, undefined, account(null)],
    [{ resetsAt: hours(3) }, undefined, account(null)],
  ];
  for (const [quotaLimits, apiErrorParams, limit] of cases) {
    const line = claudeLine("assistant", { content: text("Limit"), stop_reason: "stop_sequence" }, { isApiErrorMessage: true, apiError: "usage_limit_reached", apiErrorStatus: 429, quotaLimits, apiErrorParams });
    assert.deepEqual(await entriesOf(context, claude, [line]), [{ kind: "ended", id: "u/end", atMilliseconds: at, how: "failed", reason: "Limit", isTemporary: true, limit }], JSON.stringify(quotaLimits));
  }
});

test("Claude Code: the line with only the thinking doesn't take the place of the answer", async (context) => {
  const thinking = claudeLine("assistant", { content: [{ type: "thinking", thinking: "private" }], stop_reason: "end_turn" });
  const entries = await entriesOf(context, claude, [claude.received(header("one")), thinking, ...claude.reply("answer")]);
  assert.deepEqual(turnOf(entries, "one"), { kind: "finished", answer: "answer" });
});

test("Claude Code: a message sent while it works appears once", async (context) => {
  const queued = { type: "queued_command", commandMode: "prompt", origin: { kind: "human" }, prompt: header("one") };
  const lines = [
    { type: "queue-operation", operation: "enqueue", timestamp: time(5), content: header("one") },
    { type: "queue-operation", operation: "remove", timestamp: time(5), content: header("one") },
    { type: "attachment", uuid: "a", timestamp: time(5), attachment: queued },
  ];
  assert.deepEqual(short(await entriesOf(context, claude, lines)), [`received ${header("one")}`]);
  assert.deepEqual(short(await entriesOf(context, claude, [{ ...lines[2], attachment: { ...queued, prompt: text(header("one")) } }])), [`received ${header("one")}`]);
  assert.deepEqual(await entriesOf(context, claude, lines.slice(0, 2)), []);
});

test("Claude Code: what it writes by itself with the role of the user isn't received", async (context) => {
  const content = header("one");
  const lines: readonly Line[] = [
    { type: "api-request-blob", uuid: "b", timestamp: time(5), message: { role: "user", content } },
    claudeLine("user", { content }, { isCompactSummary: true }),
    claudeLine("user", { content }, { isMeta: true }),
    claudeLine("user", { content }, { isSidechain: true }),
    claudeLine("user", { content }, { origin: { kind: "peer" } }),
    { type: "attachment", uuid: "a", timestamp: time(5), attachment: { type: "queued_command", isMeta: true, prompt: content } },
    { type: "attachment", uuid: "a", timestamp: time(5), attachment: { type: "other", prompt: content } },
  ];
  for (const line of lines) assert.deepEqual(await entriesOf(context, claude, [line]), [], JSON.stringify(line));
});

test("Claude Code: the notice of the end of a work begins a turn, and its text isn't received", async (context) => {
  const notice = claudeLine("user", { content: header("one") }, { origin: { kind: "task-notification" } });
  assert.deepEqual(short(await entriesOf(context, claude, [notice])), ["began"]);
  assert.deepEqual(await entriesOf(context, claude, [{ ...notice, isSidechain: true }]), []);
  const entries = await entriesOf(context, claude, [claude.received(header("one")), ...claude.reply("answer"), notice, ...claude.reply("the command ended")]);
  assert.deepEqual(turnOf(entries, "one"), { kind: "finished", answer: "answer" });
});

const noticeText = (status: string | null, ...keys: readonly string[]) => `<task-notification>\n${keys.map((key) => `<task-id>${key}</task-id>\n`).join("")}${status === null ? "" : `<status>${status}</status>\n`}<summary>SECRET <task-id>quoted</task-id></summary>\n</task-notification>`;
const noticeLines = (content: string): readonly Line[] => [
  claudeLine("user", { content }, { origin: { kind: "task-notification" } }),
  { type: "attachment", uuid: "a", timestamp: time(5), attachment: { type: "queued_command", origin: { kind: "task-notification" }, prompt: content } },
];

test("Claude Code: a notice says which works ended, when it begins a turn and in the middle of one", async (context) => {
  const read = async (content: string) => short(await entriesOf(context, claude, noticeLines(content)));
  for (const status of ["completed", "failed", "killed", "stopped"]) assert.deepEqual(await read(noticeText(status, "one")), ["began one", "notice one"], status);
  assert.deepEqual(await read(noticeText("completed", "one", "two")), ["began one+two", "notice one+two"]);
  assert.equal(JSON.stringify(await entriesOf(context, claude, noticeLines(noticeText("completed", "one")))).includes("SECRET"), false);
  assert.deepEqual(await entriesOf(context, claude, noticeLines(noticeText("completed", "one")).map((line) => ({ ...line, isSidechain: true }))), []);
});

test("Claude Code: a notice without an end, without a work or in another format is of nobody", async (context) => {
  for (const content of [noticeText(null, "one"), noticeText("running", "one"), noticeText("completed"), "other text", ""]) assert.deepEqual(short(await entriesOf(context, claude, noticeLines(content))), ["began", "notice"], content);
});

test("Claude Code: a command of the terminal is told apart from a message", async (context) => {
  const entries = await entriesOf(context, claude, ["<command-name>/model</command-name>", "<local-command-stdout>x</local-command-stdout>", "about <command-name>"].map((content) => claudeLine("user", { content })));
  assert.deepEqual(entries.map((entry) => entry.kind === "received" && entry.isCommand === true), [true, true, false]);
});

test("Droid: each reason ends the turn in its own way", async (context) => {
  const cases = [["completed", "complete", null, false], ["spec_handoff", "complete", null, false], ["cancelled", "interrupted", "cancelled", false], ["process_exit", "interrupted", "process_exit", false], ["permission_rejected", "interrupted", "permission_rejected", false], ["not_known", "failed", "not_known", "unknown"], [undefined, "failed", null, "unknown"]] as const;
  for (const [value, how, reason, isTemporary] of cases) {
    assert.deepEqual(await entriesOf(context, droid, [{ type: "agent_turn_outcome", turnId: "t", reason: value }]), [{ kind: "ended", id: "t/end", atMilliseconds: 0, how, reason, isTemporary }]);
  }
});

test("Droid: a Stop in a permission question ends the turn of the user, and the texts of hooks aren't messages", async (context) => {
  const lines = fixture("droid-hooks").trim().split("\n").map((line): Line => JSON.parse(line));
  const entries = await entriesOf(context, droid, lines);
  assert.deepEqual(entries.map(({ kind, id }) => [kind, id]), [["received", "m1"], ["step", "m2/0"], ["ended", "m1/end"]]);
  assert.deepEqual(entries.at(-1), { kind: "ended", id: "m1/end", atMilliseconds: since + 5000, how: "interrupted", reason: "permission_rejected", isTemporary: false });
});

const hookLine = (name: string, matcher: string) => droidLine("user", [], { visibility: "user_only", hookEventName: name, hookMatcher: matcher, hookCommands: [{ command: "echo example" }], hookStatus: "completed", hookResults: [{ exitCode: 0, stdout: "example", stderr: "" }] });

test("Droid: the lines of the hooks that run when the model changes begin no turn", async (context) => {
  const turn = [droid.received(header("one")), ...droid.reply("answer")];
  const before = await entriesOf(context, droid, turn);
  assert.deepEqual(before.map(({ kind }) => kind), ["received", "reply", "ended"]);
  assert.deepEqual(await entriesOf(context, droid, [...turn, hookLine("SessionStart", "resume"), hookLine("SessionEnd", "other")]), before);
});

test("Droid: an ending without a time has the one of the line before, also in another reading", async (context) => {
  const { write, pathOf, conversations, folder } = filesOf(context, droid);
  write("one", [droid.received(header("one"))]);
  const { position } = await conversations.read(folder, "one", null);
  appendFileSync(pathOf("one"), `{"type":"agent_turn_outcome","turnId":"t","reason":"completed"}\n`);
  assert.equal((await conversations.read(folder, "one", position)).entries[0]?.atMilliseconds, since + 5000);
  write("two", [{ ...droid.toolResult("output"), timestamp: time(8) }, { type: "agent_turn_outcome", turnId: "t", reason: "cancelled" }]);
  assert.equal((await conversations.read(folder, "two", null)).entries[0]?.atMilliseconds, since + 8000);
});

test("Droid: a notice, a text only for the model and a reminder aren't received", async (context) => {
  const lines = [droidLine("user", text(header("one")), { systemNotice: true }), droidLine("user", text(header("one")), { visibility: "llm_only" }), droidLine("user", text(`<system-reminder>${header("one")}`))];
  assert.deepEqual(await entriesOf(context, droid, lines), []);
});

test("Droid: the conversation of a subagent isn't the one of the bot", async (context) => {
  const { write, conversations, folder } = world(context, droid);
  write("bot", [{ type: "session_start", id: "1" }, droid.received(header("one"))], time(10));
  write("subagent", [{ type: "session_start", id: "2", callingSessionId: "1" }, droid.received(header("one"))], time(20));
  assert.equal((await conversations.find(folder, "one", since))?.conversation, "bot");
});

[claude, droid].forEach((kind) => test(`${kind.name}: a long output of a tool isn't parsed, and a long message is`, async (context) => {
  const { write, conversations, folder } = filesOf(context, kind);
  const long = "x".repeat(70_000);
  write("one", [kind.toolResult(long), kind.received(`${long} "type":"tool_result" "type":"api-request-blob"`), kind.toolResult("short")]);
  const { mock } = context.mock.method(JSON, "parse");
  const { entries } = await conversations.read(folder, "one", null);
  const lengths = mock.calls.map(({ arguments: [line] }) => String(line).length);
  mock.restore();
  assert.equal(entries.length, 1);
  assert.deepEqual(lengths.map((length) => length > long.length), [true, false]);
}));

test("Claude Code: a long copy of a request isn't parsed", async (context) => {
  const { write, conversations, folder } = filesOf(context, claude);
  write("one", [{ type: "api-request-blob", content: "x".repeat(70_000) }, claude.received("hello")]);
  const { mock } = context.mock.method(JSON, "parse");
  await conversations.read(folder, "one", null);
  const count = mock.callCount();
  mock.restore();
  assert.equal(count, 1);
});

const resultOf = (content: unknown, isError = true) => ({ type: "tool_result", tool_use_id: "call", is_error: isError, content });

test("Droid: an image that it didn't open is said in the conversation, and no other output is", async (context) => {
  const problems = ["Unsupported image type: image/webp. Supported types: image/jpeg, image/png, image/gif", "Image file exceeds 5MB size limit. File size: 6.02MB", "Error reading file: Unable to compress image below provider size limit"];
  const others = [resultOf("Error: Error reading file: ENOENT"), resultOf(`Error: ${problems[0]}`, false), resultOf(`$ cat x\nError: ${problems[0]}`), resultOf([{ type: "text", text: "Image file: a.png" }], false)];
  const entries = await entriesOf(context, droid, [droidLine("user", [others[0], ...problems.map((problem) => resultOf(`Error: ${problem}`))]), droidLine("user", others)]);
  assert.deepEqual(entries.map((entry) => [entry.id, entry.kind === "step" && entry.title]), problems.map((problem, index) => [`m/${index + 1}`, `An image wasn't opened. ${problem}`]));
});

([[claude, droid], [droid, claude]] as const).forEach(([kind, other]) => test(`${kind.name}: a request begins only after the one before it ended, also one of ${other.name} or one that failed`, async (context) => {
  const [one, two] = [filesOf(context, kind), filesOf(context, other)];
  one.write("one", [kind.received(header("one"))]);
  two.write("one", [other.received(header("one"))]);
  const steps: string[] = [];
  const realpath = files.realpath;
  const { mock } = context.mock.method(files, "realpath", (path: string) => {
    steps.push("begins");
    return realpath(path);
  });
  syncBuiltinESMExports();
  context.after(() => {
    mock.restore();
    syncBuiltinESMExports();
  });
  const ends = () => steps.push("ends");
  const fails = () => steps.push("fails");
  await Promise.all([
    one.conversations.read(one.folder, "one", null),
    one.conversations.find(one.folder, "one", since),
    one.conversations.read(one.folder, "missing", null),
    two.conversations.find(two.folder, "one", since),
    kind.create(one.home).read(one.folder, "one", null),
  ].map((request) => request.then(ends, fails)));
  assert.deepEqual(steps, ["begins", "ends", "begins", "ends", "begins", "fails", "begins", "ends", "begins", "ends"]);
}));

([[claude, 250], [devin, 260]] as const).forEach(([kind, size]) => test(`${kind.name}: a conversation of ${size} MB is searched and read with at most 200 MB above an empty process, and five readings with at most 300`, { timeout: 120_000 }, async (context) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "agents-guild-")));
  context.after(() => rmSync(home, { recursive: true, force: true }));
  const program = fileURLToPath(new URL("fakes/large-conversation.ts", import.meta.url));
  const run = async (action: string): Promise<{ answer: number; milliseconds: number; peakMebibytes: number }> => JSON.parse((await promisify(execFile)(process.execPath, [program, action, home, kind === devin ? "devin" : "claude"])).stdout);
  const empty = Number(execFileSync(process.execPath, ["-p", "process.resourceUsage().maxRSS / 1024"], { encoding: "utf8" }));
  context.diagnostic(`make: ${(await run("make")).milliseconds} ms`);
  for (const [action, expected, limit] of [["find", 1, 200], ["findFive", 5, 200], ["read", 2, 200], ["readFive", 5, 300], ["lastTwoParts", 1, 200]] as const) {
    const { answer, milliseconds, peakMebibytes } = await run(action);
    context.diagnostic(`${action}: ${milliseconds} ms, ${Math.round(peakMebibytes - empty)} MB above an empty process`);
    assert.equal(answer, expected);
    assert.ok(peakMebibytes - empty <= limit, `${action} used ${peakMebibytes - empty} MB`);
  }
}));

test("a conversation exists only as a file of that folder", async (context) => {
  const { write, conversations, folder } = world(context, claude);
  assert.equal(await conversations.exists(folder, "one"), false);
  write("one", []);
  assert.equal(await conversations.exists(folder, "one"), true);
  assert.equal(await conversations.exists(`${folder}-other`, "one"), false);
  await assert.rejects(conversations.exists(folder, "../one"));
});

const pasted = (value: string, id = "4cc9") => `\n\n<pasted_content id="${id}">\n${value}\n</pasted_content id="${id}">\n`;
const receivedBy = async (context: TestContext, value: string) => short(await entriesOf(context, claude, [claude.received(value)]));

test("Claude Code: a message that it saved as pasted is found, read and ended without the marks", async (context) => {
  const { write, conversations, folder } = world(context, claude);
  const written = textToSend("line 1\nline 2", { mark: "one", from: "user" });
  write("one", [claude.received(pasted(written)), ...claude.reply("answer")]);
  assert.equal((await conversations.find(folder, "one", since))?.position.startsWith("0:"), true);
  const { entries } = await conversations.read(folder, "one", null);
  assert.deepEqual(short(entries), [`received ${written}`, "reply answer", "ended complete"]);
  assert.deepEqual(short((await conversations.readPage(folder, "one", null, "back")).entries), short(entries));
  assert.deepEqual(turnOf(entries, "one", true), { kind: "finished", answer: "answer" });
  const sent = { mark: "one", kind: "message", text: "line 1\nline 2", author: { kind: "user" }, delivery: 1, message: 1, room: null, state: "finished", parts: null } as const;
  const [entry] = entries;
  assert.deepEqual(receivedIn(entry?.kind === "received" ? entry.text : "", () => [sent]), [{ text: sent.text, sent }]);
});

test("Claude Code: what was typed around a pasted text stays, and each pasted text loses its own marks", async (context) => {
  assert.deepEqual(await receivedBy(context, `before${pasted("one\ntwo")}between${pasted("three")}after`), ["received before\n\none\ntwo\nbetween\n\nthree\nafter"]);
  assert.deepEqual(await receivedBy(context, pasted("  one\n\ntwo")), ["received   one\n\ntwo"]);
});

test("Claude Code: a message that waited in its queue loses the marks too", async (context) => {
  const line = { type: "attachment", uuid: "u", timestamp: time(5), attachment: { type: "queued_command", prompt: pasted(header("one")), origin: { kind: "human" } } };
  assert.deepEqual(short(await entriesOf(context, claude, [line])), [`received ${header("one")}`]);
});

test("Claude Code: words of the user that look like the marks stay", async (context) => {
  const open = '<pasted_content id="4cc9">';
  const close = '</pasted_content id="4cc9">';
  for (const value of [`${open}\none`, `one\n${close}`, `${close}\none\n${open}`, `${open}\none\n</pasted_content id="5af0">`, `${open}\none\n</pasted_content>`, `see ${open}\none\n${close}`, `${open} here\none\n${close}`, `${open}\none\n${close} here`, `${open}\none\n ${close}`]) {
    assert.deepEqual(await receivedBy(context, value), [`received ${value}`]);
  }
  const other = pasted("one", "5af0").trim();
  assert.deepEqual(await receivedBy(context, pasted(other)), [`received ${other}`]);
  assert.deepEqual(await receivedBy(context, `<pasted_content id="x">\nmine${pasted("one")}`), ['received <pasted_content id="x">\nmine\n\none']);
});
