import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createClaude } from "../server/adapters/claude/agent.ts";
import { createFolders } from "../server/adapters/files/folders.ts";
import { commandPartOf, commandTextOf, hasCommand } from "../server/core/team/command-text.ts";
import { commandFileOf } from "../server/core/team/command-file.ts";
import { commandInstructions } from "../server/core/team/instructions.ts";
import { receivedIn } from "../server/core/team/received.ts";
import { longestText } from "../server/core/team/text.ts";
import { directText, teamOfParts } from "./parts-of-deliveries.ts";
import { writeIn } from "./team-folders.ts";
import { world as worldOfSessions } from "./team-world.ts";

const text = commandTextOf("maple", "/my team/bin/guild");
const part = commandPartOf(text);
const start = "<guild-command>";

async function openedWith(context: TestContext, { given = text as string | null, isNew = false } = {}) {
  const world = await teamOfParts(context);
  let session = 1;
  const reopen = (other: string | null, begins = false, conversation = "talk") => {
    world.sessions.end(session, 5, null);
    session = world.sessions.begin(1, conversation, 6, "one", false, { command: other === null ? { kind: "inInstructions" } : { kind: "given", text: other }, isNew: begins });
  };
  reopen(given, isNew);
  world.file.digest = "one";
  return { ...world, reopen, session: () => session, turn: (mark: string, words = "hello") => world.turn(mark, words, 1, session), send: (mark: string, words = "hello") => world.send(mark, words, 1, session), claim: (mark: string) => world.claim(mark, 1, session) };
}

test("the text has only the name, the path as the shell takes it, and that the command lists the rest", () => {
  assert.equal(text, "You are maple, a bot of a team. To write to another bot and to use the team, run '/my team/bin/guild'. Without options it lists what it does.");
  const other = commandTextOf("map\nle\r\n<guild>\u001b", "/it's/bin/guild");
  assert.ok(["\n", "\r", "\u001b", "<guild"].every((words) => !other.includes(words)));
  assert.ok(other.startsWith("You are map le &lt;guild>, a bot") && other.includes(String.raw`run '/it'\''s/bin/guild'.`));
});

test("instructions have the command only with its present whole path, plain or as the shell takes it", () => {
  const path = commandFileOf("/it's a team");
  assert.ok(hasCommand(commandInstructions("maple", path), path) && hasCommand(`run ${path}`, path));
  for (const other of [null, "", "run team", commandInstructions("maple", "/old/bin/guild")]) assert.equal(hasCommand(other, path), false);
  for (const other of ["/t/bin/guild", "run /t/bin/guild.", "`/t/bin/guild`", "/t/bin/guild\n"]) assert.ok(hasCommand(other, "/t/bin/guild"), other);
  for (const other of ["/old/t/bin/guild", "/t/bin/guild-old", "/t/bin/guild/x", "/t/bin/guild.sh", "'/old/t/bin/guild'"]) assert.equal(hasCommand(other, "/t/bin/guild"), false, other);
});

test("Claude Code receives the text in one argument of the two commands that open a bot, and never beside one of the user", () => {
  const agent = createClaude(["claude"]);
  assert.deepEqual(agent.beginCommand("one", null, text), ["claude", "--append-system-prompt", text, "--session-id", "one"]);
  assert.deepEqual(agent.resumeCommand("one", null, text), ["claude", "--append-system-prompt", text, "--resume", "one"]);
  assert.deepEqual([agent.takesText, agent.resumeCommand("one"), agent.startCommand("hi")], [true, ["claude", "--resume", "one"], ["claude", "hi"]]);
  for (const own of [["--append-system-prompt", "x"], ["--append-system-prompt=x"], ["--append-system-prompt-file", "x"], ["--append-system-prompt-file=x"], ["--system-prompt-snapshot", "off"]]) {
    const other = createClaude(["claude", ...own]);
    assert.deepEqual([other.takesText, other.beginCommand("one", null, text)], [false, ["claude", ...own, "--session-id", "one"]]);
  }
});

test("a conversation from before receives the text once, in its first message, and another opening doesn't repeat it", async (context) => {
  const { turn, reopen, sentWith } = await openedWith(context);
  const first = turn("a");
  assert.equal(first, directText("a", `${part}hello`));
  assert.deepEqual(receivedIn(first, () => [sentWith("a")]).map((shown) => shown.text), ["hello"]);
  assert.equal(sentWith("a").parts, part);
  assert.equal(turn("b"), directText("b", "hello"));
  reopen(text);
  assert.equal(turn("c"), directText("c", "hello"));
});

test("a conversation that began with the text doesn't receive it in a message, and one that began with another does", async (context) => {
  const { turn, reopen } = await openedWith(context, { isNew: true });
  assert.equal(turn("a"), directText("a", "hello"));
  reopen(text);
  assert.equal(turn("b"), directText("b", "hello"));
  const moved = commandTextOf("maple", "/new/bin/guild");
  reopen(moved);
  assert.equal(turn("c"), directText("c", `${commandPartOf(moved)}hello`));
  assert.equal(turn("d"), directText("d", "hello"));
  reopen(text);
  assert.equal(turn("e"), directText("e", `${part}hello`));
});

test("without a text in the present opening, no message has it", async (context) => {
  const { turn, reopen } = await openedWith(context, { given: null, isNew: true });
  assert.equal(turn("a"), directText("a", "hello"));
  reopen(text);
  assert.ok(turn("b").includes(start));
});

test("a message that hc refused takes the text again, and one in doubt isn't sent again because of it", async (context) => {
  const { send, claim, change, queue } = await openedWith(context);
  const refused = send("a");
  assert.ok(refused.text.includes(part));
  change(refused.delivery.id, { kind: "sendAnswered", mark: "a", report: { kind: "refused", reason: "notIdle" } });
  const again = claim("b");
  assert.equal(again.delivery.id, refused.delivery.id);
  assert.ok(again.text.includes(part));
  change(again.delivery.id, { kind: "sendDoubted" });
  assert.equal(queue.openOf(1).length, 1);
  assert.equal(queue.hasWaiting(1), false);
});

test("a refused message doesn't change what the conversation knows", async (context) => {
  const { turn, send, claim, change, reopen } = await openedWith(context);
  assert.ok(turn("a").includes(start));
  reopen(commandTextOf("maple", "/new/bin/guild"));
  const refused = send("b");
  assert.ok(refused.text.includes(start));
  change(refused.delivery.id, { kind: "sendAnswered", mark: "b", report: { kind: "refused", reason: "notIdle" } });
  reopen(text);
  assert.equal(claim("c").text, directText("c", "hello"));
});

test("a text that never arrived, or that disappeared from the conversation, goes again in the next message", async (context) => {
  for (const doubt of ["never proved", "mark gone"]) {
    const { send, arrive, change, turn, folder } = await openedWith(context);
    send("a");
    if (doubt === "mark gone") arrive(1, "a");
    change(1, doubt === "mark gone" ? { kind: "markMissing", mark: "a" } : { kind: "sendDoubted" });
    change(1, { kind: "cancelled", by: "user" });
    writeIn(join(folder, "team.db"), "update session set held = null");
    assert.ok(turn("b").includes(start), doubt);
    assert.ok(!turn("c").includes(start), doubt);
  }
});

test("the text belongs to the conversation that received it, also when the terminal changed to another", async (context) => {
  const { send, arrive, end, sessions, session, turn, reopen, rows } = await openedWith(context);
  const first = send("a");
  arrive(first.delivery.id, "a");
  assert.equal(sessions.saveConversation(session(), "cleared", 1_000_000), "saved");
  end(first.delivery.id, "a");
  assert.deepEqual(rows("select command_in from mark"), [["cleared"]]);
  assert.equal(turn("b"), directText("b", "hello"));
  assert.equal(sessions.saveConversation(session(), "resumed by hand", 2_000_000), "saved");
  assert.ok(turn("c").includes(start));
  reopen(text, false, "talk");
  assert.ok(turn("d").includes(start));
  reopen(text, false, "cleared");
  assert.ok(!turn("e").includes(start));
});

test("the text never cuts or holds a message, and goes with the next one that has space", async (context) => {
  const { turn } = await openedWith(context);
  const long = "x".repeat(longestText - directText("a", "").length - 10);
  assert.equal(turn("a", long), directText("a", long));
  assert.ok(turn("b").includes(start));
});

test("the text comes first, before the other parts", async (context) => {
  const { turn, note, file } = await openedWith(context);
  file.digest = "two";
  note("Example");
  const sent = turn("a");
  const places = [start, "<guild-instructions>", "<guild-team-notes>", "hello"].map((words) => sent.indexOf(words));
  assert.deepEqual(places, places.toSorted((one, other) => one - other));
  assert.ok(!places.includes(-1));
});

test("the instructions are read at each opening, and the session says what the agent received", async (context) => {
  const command = "/my team/bin/guild";
  const { open, terminals, folder, files, rows } = await worldOfSessions(context, undefined, command);
  const { sessions, team } = await open();
  const file = join(folder, "ant", "AGENTS.md");
  const given = commandTextOf("ant", command);
  const openedCommand = () => terminals.opened.at(-1)?.command;
  const reopen = async () => {
    await sessions.turnOff(1);
    assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
    return team.sessions.bot(1)?.session?.command;
  };
  assert.deepEqual(await reopen(), { kind: "given", text: given });
  assert.deepEqual(openedCommand(), ["claude", "--append-system-prompt", given, "--session-id", "conversation-1"]);
  files.add(`${join(folder, "ant")} conversation-1`);
  writeFileSync(file, commandInstructions("ant", command));
  assert.deepEqual(await reopen(), { kind: "inInstructions" });
  assert.deepEqual(openedCommand(), ["claude", "--resume", "conversation-1"]);
  const before = commandInstructions("ant", "/my team/bin/team");
  writeFileSync(file, before);
  assert.deepEqual(await reopen(), { kind: "given", text: given });
  assert.equal(readFileSync(file, "utf8"), before);
  assert.deepEqual(openedCommand(), ["claude", "--append-system-prompt", given, "--resume", "conversation-1"]);
  assert.deepEqual(rows("select began from session order by id"), [["conversation-1"], [null], [null]]);
  rmSync(file);
  assert.deepEqual(await reopen(), { kind: "given", text: given });
});

test("a bot whose command in the configuration has its own text says it, and receives none", async (context) => {
  const { open, terminals } = await worldOfSessions(context, undefined, "/t/bin/guild", ["claude", "--append-system-prompt", "mine"]);
  const { sessions, team } = await open();
  await sessions.turnOn(1);
  assert.deepEqual(team.sessions.bot(1)?.session?.command, { kind: "ownOption" });
  assert.deepEqual(terminals.opened.at(-1)?.command, ["claude", "--append-system-prompt", "mine", "--session-id", "conversation-1"]);
});

test("a file is read as text only when it is a common one of up to 1 MiB", async (context) => {
  const { folder } = await worldOfSessions(context);
  writeFileSync(join(folder, "one"), "é text");
  writeFileSync(join(folder, "long"), "x".repeat(1024 * 1024 + 1));
  const { textOf } = createFolders();
  assert.deepEqual(await Promise.all(["one", "long", "none", "ant"].map((name) => textOf(folder, name))), ["é text", null, null, null]);
});
