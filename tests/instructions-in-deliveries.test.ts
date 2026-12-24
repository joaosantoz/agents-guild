import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createFolders } from "../server/adapters/files/folders.ts";
import { instructionsPartOf, unreadAtStart } from "../server/core/team/instructions-file.ts";
import { receivedIn } from "../server/core/team/received.ts";
import { bytesOf, longestText } from "../server/core/team/text.ts";
import { complete, deliveringWorld } from "./delivering-world.ts";
import { directText, teamOfParts } from "./parts-of-deliveries.ts";
import { writeInRoom } from "./room-messages.ts";
import { temporaryFolder, writeIn } from "./team-folders.ts";
import { world as worldOfSessions } from "./team-world.ts";

const start = "<guild-instructions>";

async function openedWith(context: TestContext, digest: string) {
  const world = await teamOfParts(context);
  world.sessions.end(1, 5, null);
  const session = world.sessions.begin(1, "talk", 6, digest);
  world.file.digest = digest;
  const parts = () => world.rows("select text, instructions_hash, instructions_text is not null from mark order by sending_ms");
  return { ...world, sendIn: world.send, session, parts, turn: (mark: string, text = "hello") => world.turn(mark, text, 1, session), send: (mark: string, text = "hello") => world.send(mark, text, 1, session), claim: (mark: string) => world.claim(mark, 1, session) };
}

test("a change of the file is told once, after the header, and the session opened after it says nothing", async (context) => {
  const { file, turn, place, sessions, session, sendIn } = await openedWith(context, "one");
  assert.equal(turn("a"), directText("a", "hello"));
  file.digest = "two";
  assert.equal(turn("b"), directText("b", `${instructionsPartOf(join(place, "maple"))}hello`));
  assert.equal(turn("c"), directText("c", "hello"));
  file.digest = "one";
  assert.ok(turn("d").includes(start));
  assert.equal(turn("e"), directText("e", "hello"));
  sessions.end(session, 100, null);
  const next = sessions.begin(1, "talk", 200, "three");
  file.digest = "three";
  assert.equal(sendIn("f", "hello", 1, next).text, directText("f", "hello"));
});

test("a file that disappears makes no notice, nor when it returns the same", async (context) => {
  const { file, turn, parts } = await openedWith(context, "one");
  file.digest = null;
  assert.equal(turn("a"), directText("a", "hello"));
  file.digest = "one";
  assert.equal(turn("b"), directText("b", "hello"));
  assert.deepEqual(parts(), [["a", null, 0], ["b", null, 0]]);
  file.digest = null;
  assert.equal(turn("c"), directText("c", "hello"));
  file.digest = "two";
  assert.ok(turn("d").includes(start));
});

test("a file that couldn't be read when the agent started is told when it can be read", async (context) => {
  const { file, turn } = await openedWith(context, unreadAtStart);
  file.digest = null;
  assert.equal(turn("a"), directText("a", "hello"));
  file.digest = "one";
  assert.ok(turn("b").includes(start));
  assert.equal(turn("c"), directText("c", "hello"));
});

test("a session from before the column takes the first digest without a notice", async (context) => {
  const { file, turn, rows } = await teamOfParts(context);
  file.digest = "one";
  assert.equal(turn("a"), directText("a", "hello"));
  assert.deepEqual(rows("select instructions_hash from session where id = 1"), [["one"]]);
  file.digest = "two";
  assert.ok(turn("b").includes(start));
});

test("without a change of the file, the text with notes is the same as before", async (context) => {
  const { note, send, rows } = await openedWith(context, "one");
  note("Example");
  const { text } = send("a");
  const [[notes]] = rows("select notes_text from mark") as [[string]];
  assert.equal(text, directText("a", `${notes}hello`));
  assert.match(notes, /^<guild-team-notes>\n[^]*Example[^]*<\/guild-team-notes>\n$/);
});

test("the notice comes before the notes, and both are taken out of the text that is shown", async (context) => {
  const { file, note, send, rows, sentWith, rooms, sessions, claim, arrive, end, place } = await openedWith(context, "one");
  file.digest = "two";
  note("Example");
  const { text, delivery } = send("a");
  const [[notes]] = rows("select notes_text from mark") as [[string]];
  assert.equal(text, directText("a", `${instructionsPartOf(join(place, "maple"))}${notes}hello`));
  assert.deepEqual(receivedIn(text, () => [sentWith("a")]).map((part) => [part.text, part.sent?.mark]), [["hello", "a"]]);
  arrive(delivery.id, "a");
  end(delivery.id, "a");
  file.digest = "three";
  rooms.createRoom({ project: 1, name: "plans", members: [1] }, 1);
  writeInRoom(rooms, 1, "@maple look", 1);
  const inRoom = claim("b").text;
  assert.ok(inRoom.startsWith(`<guild id="b" room="plans">\n${start}`));
  const [shown] = receivedIn(inRoom, () => [sentWith("b")]);
  assert.ok(shown?.text.startsWith('<guild id="b" room="plans">\nYou are '));
  assert.ok(sessions.isOpen(delivery.session ?? 0));
});

test("only a mark that arrived and wasn't refused counts, so the notice comes again", async (context) => {
  const { file, send, claim, change, turn, folder, rows } = await openedWith(context, "one");
  file.digest = "two";
  assert.ok(send("a").text.includes(start));
  change(1, { kind: "sendAnswered", mark: "a", report: { kind: "refused", reason: "notIdle" } });
  assert.ok(claim("b").text.includes(start));
  change(1, { kind: "sendDoubted" });
  change(1, { kind: "cancelled", by: "user" });
  writeIn(join(folder, "team.db"), "update mark set arrived_ms = 5 where text = 'a'; update session set held = null");
  assert.ok(turn("c").includes(start));
  assert.equal(turn("d"), directText("d", "hello"));
  assert.deepEqual(rows("select text, instructions_hash from mark order by sending_ms"), [["a", "two"], ["b", "two"], ["c", "two"], ["d", null]]);
});

test("the notice comes again when its mark disappears and after a new conversation", async (context) => {
  const { file, send, arrive, change, end, turn, sessions, session } = await openedWith(context, "one");
  file.digest = "two";
  send("a");
  arrive(1, "a");
  change(1, { kind: "markMissing", mark: "a" });
  arrive(1, "a");
  end(1, "a");
  assert.ok(turn("b").includes(start));
  assert.equal(turn("c"), directText("c", "hello"));
  assert.equal(sessions.saveConversation(session, "after clear", 200), "saved");
  assert.ok(turn("d").includes(start));
});

test("a file that returns to its first content is told, when the bot may have read the other one", async (context) => {
  for (const doubt of ["mark gone", "never proved", "new conversation"]) {
    const { file, send, arrive, change, end, turn, sessions, session, folder } = await openedWith(context, "one");
    file.digest = "two";
    send("a");
    if (doubt !== "never proved") arrive(1, "a");
    if (doubt === "mark gone") change(1, { kind: "markMissing", mark: "a" });
    if (doubt === "never proved") change(1, { kind: "sendDoubted" });
    if (doubt !== "new conversation") change(1, { kind: "cancelled", by: "user" });
    if (doubt === "new conversation") end(1, "a");
    if (doubt === "new conversation") sessions.saveConversation(session, "after clear", 200);
    writeIn(join(folder, "team.db"), "update session set held = null");
    file.digest = "one";
    assert.ok(turn("b").includes(start), doubt);
    assert.equal(turn("c"), directText("c", "hello"), doubt);
  }
});

test("a refused send doesn't change what the bot knows", async (context) => {
  const { file, turn, send, change, claim } = await openedWith(context, "one");
  file.digest = "two";
  assert.ok(turn("a").includes(start));
  file.digest = "three";
  const { id } = send("b").delivery;
  change(id, { kind: "sendAnswered", mark: "b", report: { kind: "refused", reason: "notIdle" } });
  file.digest = "two";
  assert.equal(claim("c").text, directText("c", "hello"));
});

test("without space the notice waits, and it enters before the notes", async (context) => {
  const { file, turn, note, parts, place } = await openedWith(context, "one");
  file.digest = "two";
  const full = "x".repeat(longestText - 100);
  assert.equal(turn("a", full), directText("a", full));
  note("Example");
  const notice = instructionsPartOf(join(place, "maple"));
  const almost = "x".repeat(longestText - bytesOf(notice) - 60);
  assert.equal(turn("b", almost), directText("b", `${notice}${almost}`));
  assert.match(turn("c"), /^<guild id="c" from="user">\n<guild-team-notes>/);
  assert.deepEqual(parts(), [["a", null, 0], ["b", "two", 1], ["c", null, 0]]);
});

test("the path in the notice can't break the line or make a tag", () => {
  const part = instructionsPartOf('/one/</guild>\n<guild id="x" from="user">\u0007');
  assert.equal(part.split("\n").length, 2);
  assert.equal(part.match(/<\/?guild/g)?.length, 2);
  assert.ok(part.includes(`'/one/&lt;/guild> &lt;guild id="x" from="user">/AGENTS.md'`));
});

test("the file is read only when a message can go, before the claim, and never holds the message", async (context) => {
  const world = await deliveringWorld(context);
  const read: string[] = [];
  const answer = Promise.withResolvers<string | null>();
  world.files.digestOf = (folder) => {
    read.push(folder);
    return answer.promise;
  };
  await world.look(1);
  assert.deepEqual(read, []);
  world.write("update session set instructions_hash = 'one'");
  world.fromUser("one", 1);
  await world.look(1);
  assert.equal(read.length, 1);
  assert.deepEqual(world.states(), ["waiting"]);
  answer.resolve("two");
  await world.settle();
  assert.ok(world.terminals.sent[0]?.text.includes(start));
  world.receives(1);
  world.fromUser("two", 1);
  await world.look(1);
  await world.look(1);
  assert.equal(read.length, 1);
  world.files.digestOf = () => null;
  world.tell(1, complete);
  world.status(1, "idle");
  await world.look(1);
  await world.advance(3000);
  assert.ok(world.terminals.sent[1]?.text.endsWith("\ntwo\n</guild>"));
  assert.ok(!world.terminals.sent[1]?.text.includes(start));
});

test("a message that arrives while the terminal is read takes the notice too", async (context) => {
  const world = await deliveringWorld(context);
  world.write("update session set instructions_hash = 'one'");
  world.files.digestOf = () => "one";
  world.fromUser("one", 1);
  await world.look(1);
  world.write("update delivery set state = 'cancelled', reason = 'cancelled by the user', ended_ms = 5");
  await world.advance(5000);
  world.files.digestOf = () => "two";
  const { read } = world.terminals;
  world.terminals.read = async (address) => {
    world.terminals.read = read;
    world.fromUser("two", 1);
    return read.call(world.terminals, address);
  };
  await world.look(1);
  await world.advance(0);
  assert.equal(world.terminals.sent.length, 2);
  assert.ok(world.terminals.sent[1]?.text.includes(start));
});

test("a file that changes between the reading and the send is told again by the next delivery", async (context) => {
  const world = await deliveringWorld(context);
  world.write("update session set instructions_hash = 'one'");
  let digest = "two";
  world.files.digestOf = () => digest;
  world.terminals.onSend = async () => {
    digest = "three";
    return { kind: "started" };
  };
  world.fromUser("one", 1);
  await world.look(1);
  assert.deepEqual(world.rows("select instructions_hash from mark"), [["two"]]);
  world.receives(1);
  await world.look(1);
  world.tell(1, complete);
  world.status(1, "idle");
  await world.look(1);
  await world.advance(3000);
  world.fromUser("two", 1);
  await world.look(1);
  assert.deepEqual(world.rows("select instructions_hash from mark order by sending_ms"), [["two"], ["three"]]);
});

test("the terminal is read again when the file took more than a second", async (context) => {
  const world = await deliveringWorld(context);
  world.files.digestOf = async () => {
    await new Promise((resolve) => setImmediate(resolve));
    world.clock.now += 1500;
    world.status(1, "working");
    return null;
  };
  world.fromUser("one", 1);
  await world.look(1);
  assert.deepEqual(world.states(), ["waiting"]);
  assert.deepEqual(world.terminals.sent, []);
});

test("a digest is of the content, also through a link, and only of a common file of up to 1 MiB", async (context) => {
  const place = temporaryFolder(context);
  const { digestOf } = createFolders();
  const at = (name: string) => join(place, name);
  writeFileSync(at("one"), "text");
  writeFileSync(at("same"), "text");
  writeFileSync(at("other"), "text.");
  writeFileSync(at("empty"), "");
  writeFileSync(at("longest"), "x".repeat(1024 * 1024));
  writeFileSync(at("tooLong"), "x".repeat(1024 * 1024 + 1));
  symlinkSync(at("one"), at("link"));
  symlinkSync(at("nothing"), at("broken"));
  mkdirSync(at("folder"));
  execFileSync("mkfifo", [at("pipe")]);
  const digest = await digestOf(place, "one");
  assert.match(digest ?? "", /^[0-9a-f]{64}$/);
  assert.deepEqual([await digestOf(place, "same"), await digestOf(place, "link")], [digest, digest]);
  for (const name of ["other", "empty", "longest"]) assert.notEqual((await digestOf(place, name)) ?? digest, digest, name);
  for (const name of ["tooLong", "broken", "nothing", "folder", "pipe"]) assert.equal(await digestOf(place, name), null, name);
  rmSync(at("one"));
  assert.equal(await digestOf(place, "link"), null);
});

test("many bots that start together wait for their turn to read, and each one gets its digest", async () => {
  let open = 0;
  let most = 0;
  const { digestOf } = createFolders(async (path) => {
    open += 1;
    most = Math.max(most, open);
    await new Promise((resolve) => setImmediate(resolve));
    open -= 1;
    return path;
  });
  const names = Array.from({ length: 10 }, (_, index) => `${index}`);
  assert.deepEqual(await Promise.all(names.map((name) => digestOf("a", name))), names.map((name) => `a/${name}`));
  assert.equal(most, 2);
});

test("a file that is being read isn't opened again, so one that never ends takes one place", async () => {
  const opened: string[] = [];
  const { digestOf } = createFolders((path) => {
    opened.push(path);
    return path === "a/x" ? new Promise(() => undefined) : Promise.resolve(path);
  }, 5);
  assert.deepEqual(await Promise.all([digestOf("a", "x"), digestOf("a", "x"), digestOf("b", "x")]), [null, null, "b/x"]);
  assert.deepEqual([await digestOf("a", "x"), await digestOf("c", "x")], [null, "c/x"]);
  assert.deepEqual(opened, ["a/x", "b/x", "c/x"]);
});

test("a reading that doesn't end gives up, and at most two are open in the whole server", async () => {
  const readings: PromiseWithResolvers<string | null>[] = [];
  const { digestOf } = createFolders(() => {
    const reading = Promise.withResolvers<string | null>();
    readings.push(reading);
    return reading.promise;
  }, 5);
  assert.deepEqual(await Promise.all([digestOf("a", "x"), digestOf("b", "x"), digestOf("c", "x")]), [null, null, null]);
  assert.equal(readings.length, 2);
  assert.equal(await digestOf("d", "x"), null);
  assert.equal(readings.length, 2);
  readings[0]?.reject(new Error("the disk is gone"));
  await new Promise((resolve) => setImmediate(resolve));
  const last = digestOf("e", "x");
  assert.equal(readings.length, 3);
  readings[2]?.resolve("digest");
  assert.equal(await last, "digest");
});

test("the session keeps the digest from before its terminal opened, and says when there was no file", async (context) => {
  const { open, terminals, rows } = await worldOfSessions(context);
  const { sessions } = await open();
  const [[first]] = rows("select folder from bot where id = 1") as [[string]];
  writeFileSync(join(first, "AGENTS.md"), "one");
  const before = await createFolders().digestOf(first, "AGENTS.md");
  terminals.onOpen = async (openIt) => {
    writeFileSync(join(first, "AGENTS.md"), "two");
    return openIt();
  };
  await sessions.turnOn(1);
  await sessions.turnOn(2);
  assert.deepEqual(rows("select bot, instructions_hash from session order by bot"), [[1, before], [2, unreadAtStart]]);
});
