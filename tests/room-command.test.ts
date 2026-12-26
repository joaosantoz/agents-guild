import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import { actionOf } from "../server/command/words.ts";
import { commandInstructions } from "../server/core/team/instructions.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { announcedRooms } from "../server/core/team/rooms-page.ts";
import { longestText } from "../server/core/team/text.ts";
import { userRules } from "../server/core/team/user-calls.ts";
import { roomActionOf } from "../server/http/room-command.ts";
import { addBots, commandOf, runAs, sessions, start, teamIn } from "./command-team.ts";
import { rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";

const turn = (depth: number) => `
  insert into message (project, author, text, created_ms, depth) values (1, 'user', 'go', 1, ${depth});
  insert into delivery (message, project, bot) values (1, 1, 1);
  insert into mark (text, delivery, kind, sending_ms) values ('m', 1, 'message', 1);
  update delivery set session = 1, mark = 'm', sending_ms = 1, state = 'arrived'`;

async function inRoom(context: TestContext, depth: number | null = 0, rules = deliveryRules) {
  const team = await teamIn(context, temporaryFolder(context), undefined, rules);
  writeIn(team.path, `${sessions}; update bot set is_on = 1 where id = 2; ${depth === null ? "" : turn(depth)}`);
  team.rooms.createRoom({ project: 1, name: "big plans", members: [1, 2, 3] }, 1);
  const write = (text: string, ...options: readonly string[]) => runAs(team, "t1", ["room", "write", "big plans", text, ...options]);
  const messages = () => rowsIn(team.path, "select author_bot, text from message where room is not null order by id");
  return { ...team, team, write, messages };
}

test("a bot sees its rooms, and writes in one of them", async (context) => {
  const { team, write, messages, rooms, log } = await inRoom(context);
  rooms.createRoom({ project: 1, name: "others", members: [2] }, 1);
  assert.deepEqual(await runAs(team, "t1", ["room", "list"]), { code: 0, output: "big plans: ant (off), bay, cod (off)\n", errors: "" });
  assert.equal((await runAs(team, "t4", ["room", "list"])).output, "You are in no room.\n");
  assert.deepEqual(await write("@bay and @cod look"), { code: 0, output: "Message 2 is in the room. It calls bay, cod (off, its call waits).\n", errors: "" });
  assert.equal((await write("The tests pass")).output, "Message 3 is in the room. It calls nobody.\n");
  assert.deepEqual(messages(), [[1, "@bay and @cod look"], [1, "The tests pass"]]);
  assert.deepEqual([...new Set(log)], ["guild listRooms: ownRooms", "guild writeInRoom: writtenInRoom"]);
});

test("the command says that a question goes to the user", async (context) => {
  const { team, write } = await inRoom(context, 0, { ...deliveryRules, user: userRules("zoe") });
  assert.equal((await write("@bay look\n\n@zoe may I merge?")).output, "Message 2 is in the room. It calls bay, the user.\n");
  assert.equal(team.inbox.calls().length, 1);
  assert.equal((await write("Again: done\n\n@zoe may I merge?")).output, "Message 3 is in the room. It calls the user.\n");
  assert.equal(team.inbox.calls().length, 1);
});

test("a long text comes from a file, whole", async (context) => {
  const { team, messages } = await inRoom(context);
  const text = "`quotes` \"and\" $HOME\nin 'lines'";
  assert.equal((await runAs(team, "t1", ["room", "write", "big plans"], text)).code, 0);
  assert.deepEqual(messages(), [[1, text]]);
});

test("a text that the room can't accept is refused before anything is saved", async (context) => {
  const { team, write, messages } = await inRoom(context);
  const refused = [await write(" \n"), await write("a\u001b[201~b"), await runAs(team, "t1", ["room", "write", "big plans"], "a".repeat(longestText + 1))];
  assert.deepEqual(refused.map(({ code, output }) => [code, output]), [[1, ""], [1, ""], [1, ""]]);
  assert.deepEqual(refused.map(({ errors }) => /empty|control character|100001 bytes/.exec(errors)?.[0]), ["empty", "control character", "100001 bytes"]);
  assert.ok(refused.every(({ errors }) => errors.includes("Nothing was saved.")));
  assert.deepEqual(messages(), []);
  assert.equal((await runAs(team, "t1", ["room", "write", "big plans"], "a".repeat(longestText))).code, 0);
});

test("a room of others, of another project or without this name gets the same refusal, and so does an ended session", async (context) => {
  const { team, rooms, messages } = await inRoom(context);
  rooms.createRoom({ project: 1, name: "others", members: [2] }, 1);
  rooms.createRoom({ project: 2, name: "far", members: [4] }, 1);
  const errors = `You aren't in a room with this name. Nothing was saved. To see your rooms, run: ${commandOf(team.folder)} room list\n`;
  for (const name of ["others", "far", "none"]) assert.deepEqual(await runAs(team, "t1", ["room", "write", name, "x"]), { code: 1, output: "", errors });
  writeIn(team.path, "update delivery set state = 'finished', ended_ms = 2; update session set ended_ms = 2 where id = 1");
  for (const words of [["list"], ["write", "big plans", "x"]]) assert.match((await runAs(team, "t1", ["room", ...words])).errors, /works only in the terminal of a bot/);
  assert.deepEqual([rooms.roomsOf(1), rooms.roomsOf(2)?.map(({ name }) => name)], [null, ["big plans", "others"]]);
  assert.deepEqual(messages(), []);
});

test("the command says why a call woke nobody, and how to reach one bot", async (context) => {
  const over = await inRoom(context, 2);
  assert.equal((await over.write("@bay look")).output, `Message 2 is in the room. It calls nobody.\nNot called: bay. After three answers in a row, a bot calls nobody. The user can make the call on the page. To write to one bot, run: ${commandOf(over.team.folder)} message NAME\n`);
  const unknown = await inRoom(context, null);
  assert.match((await unknown.write("@bay look")).output, /^Message 1 .* It calls nobody\.\nNot called: bay\. The app can't tell which message of the user or of a bot began this turn/);
  assert.equal((await unknown.write("@everyone look")).output, "Message 2 is in the room. It calls nobody.\nOnly the user can call @everyone. Write the names of the bots that you need.\n");
  const told = await inRoom(context, 0);
  writeIn(told.path, "update message set author = 'app'");
  assert.match((await told.write("@bay look")).output, /Not called: bay\. The app can't tell which message/);
  assert.ok(!(await unknown.write("about `@everyone`")).output.includes("Only the user"));
});

test("a repeated command says which message has the text, and the number writes it again once", async (context) => {
  const { write, messages } = await inRoom(context);
  await write("The tests pass");
  assert.deepEqual(await write("The tests pass"), { code: 0, output: "Message 2, of 1970-01-01T00:00:00.005Z, already says this. Nothing was saved. To write it again on purpose, add: --after 2\n", errors: "" });
  assert.match((await write("The tests pass", "--after", "2")).output, /^Message 3 is in the room/);
  assert.match((await write("The tests pass", "--after", "2")).output, /^Message 3, .*--after 3\n$/);
  assert.equal(messages().length, 2);
});

test("the words of the command, and its wrong uses", () => {
  const writing = { room: "plans", after: null };
  assert.deepEqual(actionOf(["room", "write", "plans", "x"]), { kind: "writeInRoom", ...writing, text: "x" });
  [["room", "write", "plans"], ["room", "write", "plans", "-"]].forEach((words) => assert.deepEqual(actionOf(words), { kind: "writeInRoom", ...writing, text: "-" }));
  assert.deepEqual(actionOf(["room", "write", "plans", "--after", "7"]), { kind: "writeInRoom", room: "plans", text: "-", after: 7 });
  assert.deepEqual(actionOf(["room", "write", "plans", "x", "--after", "7"]), { kind: "writeInRoom", room: "plans", text: "x", after: 7 });
  const intoRoom = { kind: "writeInRoom", room: "plans", text: "x", inRoom: true };
  assert.deepEqual([["--in-room"], ["--in-room", "--after", "7"], ["--after", "7", "--in-room"]].map((options) => actionOf(["room", "write", "plans", "x", ...options])), [{ ...intoRoom, after: null }, { ...intoRoom, after: 7 }, { ...intoRoom, after: 7 }]);
  assert.deepEqual(actionOf(["room", "write", "plans", "--in-room"]), { kind: "writeInRoom", room: "plans", text: "-", after: null, inRoom: true });
  [["--in-room", "x"], ["x", "--in-room", "--in-room"], ["x", "--in-room", "y"]].forEach((words) => assert.equal(actionOf(["room", "write", "plans", ...words]), null, words.join(" ")));
  const wrong = [["room"], ["room", "other"], ["room", "list", "x"], ["room", "write"], ["room", "write", "plans", "a", "b"], ["room", "write", "plans", "--after"], ["room", "write", "plans", "x", "--after", "0"], ["room", "write", "plans", "x", "--after", "y"], ["room", "write", "plans", "--help"], ["room", "write", "plans", "--after=7"], ["room", "write", "plans", "-f"]];
  ["- one\n- two", "-5 degrees", "--help shows the options"].forEach((text) => assert.deepEqual(actionOf(["room", "write", "plans", text]), { kind: "writeInRoom", ...writing, text }));
  wrong.forEach((words) => assert.equal(actionOf(words), null, words.join(" ")));
});

test("the server refuses a request to a room without its form", () => {
  const good = { kind: "writeInRoom", room: "plans", text: "x", after: null };
  assert.deepEqual(roomActionOf({ ...good, inRoom: true }), { ...good, inRoom: true });
  assert.deepEqual([roomActionOf(good), roomActionOf({ ...good, after: 2 }), roomActionOf({ kind: "listRooms", room: "x" })], [good, { ...good, after: 2 }, { kind: "listRooms" }]);
  [{ room: 1 }, { text: undefined }, { after: undefined }, { after: 0 }, { after: "2" }, { kind: "other" }, { inRoom: false }, { inRoom: "yes" }].forEach((changes) => assert.equal(roomActionOf({ ...good, ...changes }), null, JSON.stringify(changes)));
});

test("the page and the queue hear of a message that a bot writes by itself", async (context) => {
  const { rooms } = await inRoom(context);
  let changes = 0;
  assert.equal(announcedRooms(rooms, () => (changes += 1), () => undefined).writeAsBot({ session: 1, room: "big plans", text: "x", after: null }, 5).kind, "saved");
  assert.equal(changes, 1);
});

function serverOf(context: TestContext, folder: string, terminals: string) {
  return {
    serve: async (dies: string) => {
      const server = spawn(process.execPath, [fileURLToPath(new URL("command-server.ts", import.meta.url)), folder, terminals, dies], { stdio: ["pipe", "pipe", "inherit"] });
      context.after(() => server.kill("SIGKILL"));
      await once(server.stdout, "data");
    },
    run: async () => {
      const { pid, result } = start(folder, ["room", "write", "plans", "Hello"]);
      writeFileSync(terminals, JSON.stringify({ t1: { session: { createdAtMilliseconds: 10 }, isLive: true, processId: pid } }));
      return result;
    },
  };
}

for (const moment of ["before", "after"]) {
  test(`a server killed ${moment} it saves the message of a room gives code 3, and the same command again leaves one message`, async (context) => {
    const place = temporaryFolder(context);
    const folder = join(place, "team");
    const terminals = join(place, "terminals.json");
    const prepared = await openTeam({ rules: deliveryRules, folder, now: () => 1 });
    addBots(prepared.store, place);
    prepared.rooms.createRoom({ project: 1, name: "plans", members: [1, 2] }, 1);
    await prepared.close();
    writeIn(join(folder, "team.db"), sessions);
    const { serve, run } = serverOf(context, folder, terminals);
    await serve(moment);
    const { code, errors } = await run();
    assert.deepEqual([code, errors], [3, "The server of the team didn't answer. The message may have been saved. It is safe to run the same command again.\n"]);
    await serve("");
    assert.match((await run()).output, moment === "before" ? /^Message 1 is in the room/ : /^Message 1, .* already says this/);
    assert.deepEqual(rowsIn(join(folder, "team.db"), "select text from message"), [["Hello"]]);
  });
}

const threadTurn = `
  insert into mark (text, delivery, kind, sending_ms) values ('m', 1, 'message', 1);
  update delivery set session = 1, mark = 'm', sending_ms = 1, state = 'arrived' where id = 1`;
const nextTurnInRoom = `
  update delivery set state = 'finished', ended_ms = 2 where id = 1;
  insert into message (project, author, text, created_ms, room) values (1, 'user', '@ant again', ${Date.now()}, 1);
  insert into delivery (message, project, bot, room) select max(id), 1, 1, 1 from message;
  insert into mark (text, delivery, kind, sending_ms) values ('n', 2, 'message', 2);
  update delivery set session = 1, mark = 'n', sending_ms = 2, state = 'arrived' where id = 2`;

async function inThread(context: TestContext) {
  const it = await inRoom(context, null);
  const saved = [
    it.rooms.saveMessage({ room: 1, text: "the plan", request: crypto.randomUUID(), expected: [] }, 1),
    it.rooms.saveInThread({ first: 1, text: "@ant look", request: crypto.randomUUID(), expected: [1] }, 1),
  ];
  assert.deepEqual(saved.map(({ kind }) => kind), ["saved", "saved"]);
  writeIn(it.path, threadTurn);
  return it;
}

test("in a turn of a thread the command writes there, with --in-room in the room, and the answer says where", async (context) => {
  const { write, path } = await inThread(context);
  assert.equal((await write("@bay see")).output, "Message 3 is in the thread. It calls bay.\n");
  assert.equal((await write("for all", "--in-room")).output, "Message 4 is in the room. It calls nobody.\n");
  assert.match((await write("@bay see", "--in-room")).output, /^Message 3 in a thread of the room, of .* already says this\. .*--after 3\n$/);
  assert.equal((await write("@bay see", "--in-room", "--after", "3")).output, "Message 5 is in the room. It calls bay.\n");
  assert.deepEqual(rowsIn(path, "select room from message where id > 2 order by id").flat(), [2, 1, 1]);
});

test("a server killed after it saves a text in a thread: the same command in a turn of the room leaves one message", async (context) => {
  const place = temporaryFolder(context);
  const folder = join(place, "team");
  const path = join(folder, "team.db");
  const terminals = join(place, "terminals.json");
  const prepared = await openTeam({ rules: deliveryRules, folder, now: () => 1 });
  addBots(prepared.store, place);
  prepared.rooms.createRoom({ project: 1, name: "plans", members: [1, 2] }, 1);
  prepared.rooms.saveMessage({ room: 1, text: "the plan", request: crypto.randomUUID(), expected: [] }, Date.now());
  prepared.rooms.saveInThread({ first: 1, text: "@ant look", request: crypto.randomUUID(), expected: [1] }, Date.now());
  await prepared.close();
  writeIn(path, `${sessions}; ${threadTurn}`);
  const { serve, run } = serverOf(context, folder, terminals);
  await serve("after");
  assert.equal((await run()).code, 3);
  assert.deepEqual(rowsIn(path, "select room.first_message from message join room on room.id = message.room where text = 'Hello'"), [[1]]);
  writeIn(path, nextTurnInRoom);
  await serve("");
  const again = await run();
  assert.match(again.output, /^Message 3 in a thread of the room, .* already says this/, again.errors);
  assert.deepEqual(rowsIn(path, "select count(*) from message where text = 'Hello'"), [[1]]);
});

test("the instructions show the command, and say what a room is for and how to end", () => {
  const instructions = commandInstructions("maple", "/team");
  assert.match(instructions, /'\/team' room list /);
  assert.match(instructions, /'\/team' room write ROOM "TEXT" /);
  assert.match(instructions, /only what the others there need to know/);
  assert.match(instructions, /said everything with `room write`, end with only `PASS`/);
});
