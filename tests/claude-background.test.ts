import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { inShell } from "../server/core/team/command-file.ts";
import { answerText, failedCheckText, reminderText, runText } from "../server/core/team/run-text.ts";
import { turnOf } from "../server/core/team/turn.ts";
import { claudeTeam, eventually, pause, skip } from "./claude-team.ts";
import { endProcess } from "./processes.ts";

test("real Claude Code: a command in the background appears until it ends, passes a /clear and doesn't return after a kill", { skip, timeout: 90_000 }, async (context) => {
  const { sessions, terminal, ready, typeWhileItWorks, send, pidOf, background, works } = await claudeTeam(context);
  const shows = (expected: readonly string[]) => eventually(`the works ${expected.join()}, and not ${JSON.stringify(works())}`, async () => (JSON.stringify(works()) === JSON.stringify(expected) ? true : null));
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  background.start();
  await send("one", "in the background: sleep 4");
  await shows(["Made-up sleep 4"]);
  await shows([]);

  const first = await send("two", "in the background: sleep 25");
  await shows(["Made-up sleep 25"]);
  await eventually("hc to show the command", async () => ((await terminal())?.status?.state === "working" ? true : null));
  await pause(1500);
  await typeWhileItWorks("/clear");
  await eventually("the new conversation", async () => (works() === "notKnown" ? true : null));
  assert.notEqual((await send("three", "hello", typeWhileItWorks)).conversation, first.conversation);
  await shows(["Made-up sleep 25"]);

  const before = (await terminal()) ?? assert.fail("no terminal");
  endProcess(pidOf(before), "SIGKILL");
  await eventually("another terminal", async () => {
    await sessions.look(1);
    const now = await terminal();
    return now?.isLive && now.session.createdAtMilliseconds !== before.session.createdAtMilliseconds ? now : null;
  });
  await ready();
  await shows([]);
  await send("four");
  await shows([]);
  assert.equal(await sessions.turnOff(1), "turnedOff");
});

test("real Claude Code: a bot thinks, runs a command, and leaves its answer not seen when the turn ends", { skip, timeout: 60_000 }, async (context) => {
  const { sessions, background, send, said, turn } = await claudeTeam(context);
  const reaches = (expected: object) => eventually(`the turn ${JSON.stringify(expected)}`, async () => (JSON.stringify(await turn()) === JSON.stringify(expected) ? true : null));
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  background.start();
  await send("one", "take 3 s");
  await reaches({ kind: "running", doing: "thinking" });
  await reaches({ kind: "none" });
  await send("two", "in the turn: sleep 4");
  await reaches({ kind: "running", doing: "command" });
  assert.equal(said.viewOf(1).lastMessage?.author.kind, "user");
  await reaches({ kind: "none" });
  const { lastMessage, unseenAnswer } = await eventually("the answer", async () => (said.viewOf(1).lastMessage?.author.kind === "self" && said.viewOf(1).unseenAnswer ? said.viewOf(1) : null));
  assert.equal(lastMessage?.text, "made-up answer");
  said.see(1, unseenAnswer?.atMilliseconds ?? 0);
  assert.equal(said.viewOf(1).unseenAnswer, null);
  assert.equal(await sessions.turnOff(1), "turnedOff");
});

test("real Claude Code: the turn that the end of a command begins doesn't replace the answer, and a message of several lines arrives without marks", { skip, timeout: 60_000 }, async (context) => {
  const { sessions, ready, send, textOf, entriesOf } = await claudeTeam(context);
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  const { conversation } = await send("one", "in the background: sleep 3");
  await eventually("the turn of the command", async () => (textOf(conversation).includes("the command ended") ? true : null));
  await ready();
  const entries = await entriesOf(conversation);
  assert.deepEqual(entries.flatMap((entry) => (entry.kind === "reply" ? [entry.text] : [])), ["made-up answer", "the command ended"]);
  const turn = turnOf(entries, "one");
  assert.deepEqual([turn.kind === "finished" && turn.answer, turn.kind === "finished" && turn.works?.map(({ kind, name }) => [kind, name])], ["made-up answer", [["command", "Made-up sleep 3"]]]);
  await send("two", "line 1\nline 2");
  assert.deepEqual((await entriesOf(conversation)).flatMap((entry) => (entry.kind === "received" ? [entry.text] : [])).at(-1), '<guild id="two" from="user">\nline 1\nline 2\n</guild>');
  assert.equal(await sessions.turnOff(1), "turnedOff");
});

test("real Claude Code: a bot runs the command of a result exactly as each text gives it", { skip, timeout: 60_000 }, async (context) => {
  const { sessions, home, send, ready } = await claudeTeam(context);
  const path = `${home}/a team/bin/guild`;
  mkdirSync(`${home}/a team/bin`, { recursive: true });
  writeFileSync(path, `#!/bin/sh\necho "$@" >> "$0.ran"\n`, { mode: 0o755 });
  const team = inShell(path);
  const texts = [
    runText({ team, key: "ONE-1", run: 1, card: { title: "Example", details: "", doneWhen: "" }, history: [], nameOf: String }) ?? "",
    reminderText({ team, key: "ONE-1", run: 2, allowsWorktree: false }),
    answerText({ team, key: "ONE-1", run: 3, question: "Which?", answer: "The first", allowsWorktree: false }),
    failedCheckText({ team, key: "ONE-1", run: 4, how: { state: "failed", ending: "exit code", code: 1 }, command: "npm test", folder: "/x", isWorktree: false, allowsWorktree: false, output: "", failures: 1, mostFailures: 4 }),
  ];
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  const ran = () => (existsSync(`${path}.ran`) ? readFileSync(`${path}.ran`, "utf8").trim().split("\n") : []);
  for (const [index, text] of texts.entries()) {
    await send(`text-${index}`, text);
    await eventually(`the command ${index + 1}`, async () => (ran().length === index + 1 ? true : null));
    await ready();
  }
  assert.deepEqual(ran(), [1, 2, 3, 4].map((run) => `card result ONE-1 --run ${run} done It works`));
  assert.equal(await sessions.turnOff(1), "turnedOff");
});
