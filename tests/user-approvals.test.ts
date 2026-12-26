import assert from "node:assert/strict";
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { readMigrations } from "../server/adapters/sqlite/migrations.ts";
import { createBoard } from "../server/core/team/board.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { userRules } from "../server/core/team/user-calls.ts";
import { botRecorderRoutes } from "../server/http/bot-starts.ts";
import { changeText } from "../web/board/text.ts";
import { biscuit, cedar, key, maple, place, user } from "./bot-start-world.ts";
import { runAs, sessions, teamIn } from "./command-team.ts";
import { rowsIn, writeIn } from "./team-folders.ts";

type Said = { readonly to?: number; readonly quoted?: number; readonly arrives?: boolean };

async function talking(context: TestContext) {
  const world = await place(context, { starters: [biscuit, cedar], rules: { ...deliveryRules, user: userRules("zoe") } });
  const { path, clock, team, read } = world;
  assert.equal(team().board.setRecorder(maple, true, 1), "changed");
  const later = () => (clock.now += 1000);
  const arrive = (message: number) =>
    writeIn(path, `insert into mark (text, delivery, kind, sending_ms, arrived_ms) select 'm' || id, id, 'message', 1, 2 from delivery where message = ${message};
      update delivery set state = 'finished', session = bot, mark = 'm' || id, sending_ms = 1, arrived_ms = 2, ended_ms = 3 where message = ${message}`);
  // What the user writes in the conversation of a bot, on the page.
  const say = (text: string, { to = maple, quoted, arrives = true }: Said = {}): number => {
    const saved = team().queue.saveUserMessage({ request: crypto.randomUUID(), project: 1, to: [to], text, quoted: quoted ?? null }, later());
    const message = saved.kind === "saved" ? saved.message : assert.fail(saved.kind);
    if (arrives) arrive(message);
    return message;
  };
  const insert = (sql: string) => (writeIn(path, sql), Number(rowsIn(path, "select max(id) from message").flat()[0]));
  // The answer of a bot to the message, as the server saves it.
  const answer = (message: number, text: string) => {
    const id = insert(`insert into message (project, author, author_bot, text, created_ms) select 1, 'bot', bot, '${text}', ${later()} from delivery where message = ${message}`);
    writeIn(path, `update delivery set answer = ${id} where message = ${message}`);
    return id;
  };
  const record = (number: number, message: number, { bot = maple, version = read(number).version } = {}) => createBoard(team().board, later).record(bot, key(number), version, message);
  const recorded = (number: number, message: number) => {
    assert.equal(record(number, message).kind, "changed");
    return read(number);
  };
  const waits = (number: number, message: number) => recorded(number, message).waitingApproval?.waitsBecause;
  const create = () => world.create({ isApproved: false });
  return { ...world, create, later, say, insert, arrive, answer, record, recorded, waits };
}

test("a recorded approval has the words, the question, the dates and the bot, and counts as the one of the user", async (context) => {
  const { create, say, answer, recorded, team, clock } = await talking(context);
  const asked = answer(say("What is next?"), "Can ONE-1 start?");
  create();
  const words = say("yes, go");
  const written = clock.now;
  const { approval, waitingApproval } = recorded(1, words);
  assert.equal(waitingApproval, undefined);
  assert.deepEqual(approval, {
    author: user,
    createdAtMilliseconds: clock.now,
    changedSince: [],
    recorded: { change: 2, recordedBy: maple, recordedAtMilliseconds: clock.now, message: words, room: null, thread: null, words: "yes, go", writtenAtMilliseconds: written, question: { message: asked, author: { kind: "bot", bot: maple }, text: "Can ONE-1 start?" } },
  });
  const [line] = team().board.cards(1, { isApproved: true });
  assert.deepEqual(line?.approval, { author: user, hasChangedSince: false });
  const last = team().board.history(key(1)).at(-1) ?? assert.fail("no history");
  assert.deepEqual([last.author, last.field, last.value], [{ kind: "bot", bot: maple }, "approval", "recorded"]);
  assert.equal(changeText(last, () => "").trim(), "recorded an approval of the user");
});

test("each refusal has its reason and saves nothing", async (context) => {
  const { create, say, insert, arrive, record, team, path, saved, ask, later } = await talking(context);
  create();
  const good = say("ONE-1 yes");
  const refused = (kind: string, message: number, given: { readonly bot?: number; readonly version?: number } = {}) => {
    const before = [saved(), rowsIn(path, "select * from user_approval")];
    assert.equal(record(1, message, given).kind, kind);
    assert.deepEqual([saved(), rowsIn(path, "select * from user_approval")], before, kind);
  };
  refused("mayNotRecord", good, { bot: biscuit });
  refused("stale", good, { version: 9 });
  refused("messageNotFound", 999);
  refused("messageNotFound", say("ONE-1 yes", { to: biscuit }));
  refused("messageNotArrived", say("ONE-1 yes", { arrives: false }));
  const ofApp = insert(`insert into message (project, author, text, created_ms) values (1, 'app', 'ONE-1 yes', ${later()}); insert into delivery (message, project, bot) select max(id), 1, 1 from message`);
  arrive(ofApp);
  refused("messageNotOfUser", ofApp);
  const ofBot = insert(`insert into message (project, author, author_bot, text, created_ms) values (1, 'bot', 2, 'ONE-1 yes', ${later()}); insert into delivery (message, project, bot) select max(id), 1, 1 from message`);
  arrive(ofBot);
  refused("messageNotOfUser", ofBot);
  const imported = insert(`insert into message (project, author, text, created_ms) values (1, 'user', 'ONE-1 yes', ${later()}); insert into delivery (message, project, bot) select max(id), 1, 1 from message`);
  arrive(imported);
  refused("messageNotFromPage", imported);
  ask(1, { kind: "approve" });
  refused("userApproved", good);
  team().board.setRecorder(maple, false, 1);
  refused("mayNotRecord", good);
});

test("a message counts in a room only for a bot that was there, with the last message of a bot before it", async (context) => {
  const { create, insert, record, recorded, later, path, team } = await talking(context);
  create();
  writeIn(path, "insert into room (project, name, created_ms) values (1, 'plans', 1), (1, 'others', 1); insert into member (room, project, bot, position, joined_after, seen) values (1, 1, 1, 1, 0, 0), (1, 1, 2, 2, 0, 0), (2, 1, 2, 1, 0, 0)");
  const inRoom = (room: number, text: string, author = "'user', null") => insert(`insert into message (project, author, author_bot, text, created_ms, room, request) values (1, ${author}, '${text}', ${later()}, ${room}, ${author.startsWith("'user'") ? `'${crypto.randomUUID()}'` : "null"})`);
  assert.equal(record(1, inRoom(2, "ONE-1 yes")).kind, "messageNotFound");
  const asked = inRoom(1, "Is ONE-1 good?", "'bot', 2");
  inRoom(1, "Let me see");
  const words = inRoom(1, "yes");
  writeIn(path, `update member set joined_after = ${words} where room = 1 and bot = 1`);
  assert.equal(record(1, words).kind, "messageNotFound");
  writeIn(path, "update member set joined_after = 0");
  const { approval } = recorded(1, words);
  assert.deepEqual([approval?.recorded?.room, approval?.recorded?.thread, approval?.recorded?.question], [1, null, { message: asked, author: { kind: "bot", bot: biscuit }, text: "Is ONE-1 good?" }]);

  create();
  const first = inRoom(1, "Is ONE-2 good?", "'bot', 2");
  inRoom(1, "Something else", "'bot', 2");
  writeIn(path, `insert into room (project, name, created_ms, parent, first_message) values (1, ' ${first}', 1, 1, ${first}); insert into member (room, project, bot, position, joined_after, seen) values (3, 1, 1, 1, 0, 0)`);
  const { recorded: inThread } = recorded(2, inRoom(3, "yes")).approval ?? assert.fail("it waits");
  assert.deepEqual([inThread?.room, inThread?.thread, inThread?.question?.message], [1, first, first]);

  create();
  inRoom(1, "Is ONE-3 good?", "'user', null");
  const own = inRoom(1, "And ONE-3?");
  writeIn(path, `insert into room (project, name, created_ms, parent, first_message) values (1, ' ${own}', 1, 1, ${own}); insert into member (room, project, bot, position, joined_after, seen) values (4, 1, 1, 1, 0, 0)`);
  const last = inRoom(4, "yes");
  assert.equal(recorded(3, last).waitingApproval?.question, null, "only a bot asks");
  writeIn(path, `insert into message (project, author, text, created_ms, room) values (1, 'user', 'imported', ${later()}, 1)`);
  const listed = team().board.messagesOfUser(maple, "plans", 2);
  assert.ok(listed && listed !== "notMember");
  assert.deepEqual(listed.map(({ id, isInThread }) => [id, isInThread]), [[last, true], [own, false]]);
});

test("the quoted message is the question, before the last answer", async (context) => {
  const { create, say, answer, recorded } = await talking(context);
  const quoted = answer(say("a"), "Can ONE-1 start?");
  answer(say("b"), "And ONE-2?");
  create();
  assert.equal(recorded(1, say("yes", { quoted })).approval?.recorded?.question?.message, quoted);
});

test("the question is the last text of the conversation, also a later one, and none while the bot was writing", async (context) => {
  const { create, say, answer, insert, recorded, waits, later, path } = await talking(context);
  [1, 2, 3].forEach(create);
  const asked = say("hi");
  const first = answer(asked, "Can ONE-1 start?");
  const inRoom = (text: string) => `insert into room (project, name, created_ms) values (1, 'plans', 1); insert into message (project, author, author_bot, text, created_ms, room) values (1, 'bot', 1, '${text}', ${later()}, 1)`;
  insert(`${inRoom("Can ONE-3 start?")}; update delivery set room = 1, answer = (select max(id) from message) where message = ${say("x")}`);
  assert.equal(recorded(1, say("yes")).approval?.recorded?.question?.message, first, "a room isn't the conversation");
  const second = insert(`insert into message (project, author, author_bot, text, created_ms) values (1, 'bot', 1, 'Can ONE-2 start?', ${later()}); insert into later_answer (delivery, turn, continues, message) select id, 't', ${first}, (select max(id) from message) from delivery where message = ${asked}`);
  const words = say("yes");
  assert.deepEqual(waits(3, words), ["noKey"]);
  assert.equal(recorded(2, words).approval?.recorded?.question?.message, second);

  answer(say("again"), "Can ONE-3 start?");
  const open = say("one more");
  const whileWriting = say("yes");
  writeIn(path, `update delivery set ended_ms = ${later()} where message = ${open}`);
  const { waitingApproval } = recorded(3, whileWriting);
  assert.deepEqual([waitingApproval?.waitsBecause, waitingApproval?.question], [["noKey"], null]);
  writeIn(path, `update delivery set state = 'arrived', ended_ms = null where message = ${open}`);
  assert.equal(recorded(3, say("yes")).waitingApproval?.question, null);
});

test("without the key of only this card, it waits and isn't an approval", async (context) => {
  const { create, say, answer, waits, start } = await talking(context);
  const cases: readonly [question: string | null, words: string, waits: readonly string[] | undefined][] = [
    [null, "yes", ["noKey"]],
    ["Can it start?", "yes", ["noKey"]],
    ["Can ONE-# and ONE-99 start?", "yes", ["noKey"]],
    ["Can ONE-# and ONE-99 start?", "yes, ONE-#", undefined],
    ["Can ONE-# start?", "no, ONE-99", ["noKey"]],
    ["Can one-# start?", "yes", undefined],
    ["Can XONE-# start?", "yes", ["noKey"]],
    [null, "one-# yes", undefined],
  ];
  for (const [question, words, expected] of cases) {
    const number = create();
    const withKey = (text: string) => text.replace("#", String(number));
    if (question) answer(say("hi"), withKey(question));
    const message = say(withKey(words));
    assert.deepEqual(waits(number, message), expected, `${question} ${words}`);
    assert.equal(start(number, cedar).kind, expected ? "withoutApproval" : "started", words);
  }
});

test("a message older than the card or than its last change waits, and one approval of a bot counts as a change", async (context) => {
  const { create, say, waits, ask, team } = await talking(context);
  const early = say("ONE-1 yes");
  create();
  assert.deepEqual(waits(1, early), ["cardChanged"]);
  const beforeRecord = say("ONE-1 yes");
  assert.deepEqual(waits(1, say("fine")), ["noKey"]);
  assert.equal(waits(1, beforeRecord), undefined, "the record that waits isn't a change");
  create();
  const before = say("ONE-2 yes");
  ask(2, { kind: "edit", details: "More" });
  assert.deepEqual(waits(2, before), ["cardChanged"]);
  for (const change of [{ title: "Another" }, { doneWhen: "It works" }]) {
    const number = create();
    const words = say(`ONE-${number} yes`);
    ask(number, { kind: "edit", ...change });
    assert.deepEqual(waits(number, words), ["cardChanged"], JSON.stringify(change));
  }
  const moved = create();
  const beforeMove = say(`ONE-${moved} yes`);
  ask(moved, { kind: "move", place: "todo", before: null });
  assert.equal(waits(moved, beforeMove), undefined, "a move isn't a change of the text");
  const taken = create();
  ask(taken, { kind: "approve" });
  const beforeTaken = say(`ONE-${taken} yes`);
  ask(taken, { kind: "unapprove" });
  assert.deepEqual(waits(taken, beforeTaken), ["cardChanged"]);
  const third = create();
  const beforeBot = say(`ONE-${third} yes`);
  team().board.setManager(cedar, true, 1);
  ask(third, { kind: "approve", reason: "Good" }, { kind: "bot", bot: cedar });
  assert.deepEqual(waits(third, beforeBot), ["cardChanged"]);
  assert.equal(team().board.card(key(third))?.approval?.author.kind, "bot", "the approval of the bot stays");
});

test("a message that was sent again after a failure keeps its first date", async (context) => {
  const { create, say, waits, team, later, arrive, path } = await talking(context);
  const failed = say("ONE-1 yes", { arrives: false });
  writeIn(path, `update delivery set state = 'cancelled', ended_ms = 1 where message = ${failed}`);
  create();
  writeIn(path, `insert into message (project, author, text, created_ms) values (1, 'user', 'ONE-1 yes', ${later()}); insert into delivery (message, project, bot) select max(id), 1, 1 from message; update delivery set repeated_as = (select max(id) from message) where message = ${failed}`);
  arrive(failed + 1);
  assert.deepEqual(waits(1, failed + 1), ["cardChanged"]);
  assert.deepEqual(team().board.messagesOfUser(maple, null, 10)?.length, 1);
});

test("one message approves more than one card only if it names each of them", async (context) => {
  const { create, say, answer, record, recorded, ask } = await talking(context);
  [1, 2, 3, 4].forEach(create);
  const both = say("ONE-1 and ONE-2, yes");
  assert.ok(recorded(1, both).approval);
  assert.ok(recorded(2, both).approval);
  assert.deepEqual(record(3, both), { kind: "namesNotAll", numbers: [3, 1, 2] });
  answer(say("hi"), "Can ONE-3 start?");
  const short = say("yes");
  assert.ok(recorded(3, short).approval);
  assert.deepEqual(record(4, short), { kind: "namesNotAll", numbers: [4, 3] });
  [5, 6, 7].forEach(create);
  const bare = say("yes");
  const change = recorded(5, bare).waitingApproval?.change ?? 0;
  assert.equal(record(6, bare).kind, "changed", "what waits approved nothing yet");
  ask(5, { kind: "confirmApproval", change });
  assert.deepEqual(record(7, bare), { kind: "namesNotAll", numbers: [7, 5] });
});

test("only the user confirms what waits, and then it is an approval", async (context) => {
  const { create, say, recorded, record, ask, read, team, start } = await talking(context);
  create();
  const message = say("yes");
  const change = recorded(1, message).waitingApproval?.change ?? assert.fail("it doesn't wait");
  assert.equal(record(1, message).kind, "alreadyWaits");
  const confirm = (caller: Parameters<typeof ask>[2], asked = change) => createBoard(team().board, () => 1).change(caller ?? user, key(1), read(1).version, { kind: "confirmApproval", change: asked }).kind;
  team().board.setManager(cedar, true, 1);
  assert.deepEqual([confirm({ kind: "bot", bot: cedar }), confirm(user, 99), confirm(user), confirm(user)], ["onlyUser", "notWaiting", "changed", "notWaiting"]);
  const { approval, waitingApproval } = read(1);
  assert.deepEqual([approval?.author, approval?.recorded?.words, waitingApproval], [user, "yes", undefined]);
  assert.equal(start(1, maple).kind, "mayNotStart");
  assert.equal(start(1, cedar).kind, "started");
});

test("a newer decision ends what waits", async (context) => {
  const { create, say, recorded, ask, read } = await talking(context);
  create();
  const change = recorded(1, say("yes")).waitingApproval?.change;
  ask(1, { kind: "approve" });
  ask(1, { kind: "unapprove" });
  assert.deepEqual([read(1).waitingApproval, read(1).approval, typeof change], [undefined, null, "number"]);
});

test("only the user takes a recorded approval back, and an old message doesn't bring it again", async (context) => {
  const { create, say, recorded, ask, waits, team, read, start } = await talking(context);
  create();
  const message = say("ONE-1 yes");
  recorded(1, message);
  team().board.setManager(cedar, true, 1);
  const asBot = (kind: "approve" | "unapprove") => createBoard(team().board, () => 1).change({ kind: "bot", bot: cedar }, key(1), read(1).version, { kind, reason: "x" }).kind;
  assert.deepEqual([asBot("approve"), asBot("unapprove")], ["approvedByUser", "onlyUser"]);
  ask(1, { kind: "unapprove" });
  assert.equal(read(1).approval, null);
  assert.deepEqual(waits(1, message), ["cardChanged"]);
  assert.equal(start(1, cedar).kind, "withoutApproval");
});

test("the bot that recorded the approval doesn't start the card, also after the user confirmed it, and another one does", async (context) => {
  const { create, say, recorded, ask, start, team } = await talking(context);
  team().board.setStarter(maple, true, 1);
  create();
  recorded(1, say("ONE-1 yes"));
  assert.equal(start(1, maple).kind, "recordedByStarter");
  assert.equal(start(1, cedar).kind, "started");
  create();
  ask(2, { kind: "confirmApproval", change: recorded(2, say("yes")).waitingApproval?.change ?? 0 });
  assert.equal(start(2, maple).kind, "recordedByStarter");
  assert.equal(start(2, cedar).kind, "started");
});

test("a card that changed after the record says so, and a newer message approves it again", async (context) => {
  const { create, say, recorded, ask, read, start } = await talking(context);
  create();
  recorded(1, say("ONE-1 yes"));
  ask(1, { kind: "edit", details: "More" });
  assert.deepEqual(read(1).approval?.changedSince.map(({ field }) => field), ["details"]);
  assert.equal(start(1, cedar).kind, "changedAfterApproval");
  assert.deepEqual(recorded(1, say("ONE-1 yes, again")).approval?.changedSince, []);
});

test("a recorded approval closes no question of the Inbox, and the confirmation of the user does", async (context) => {
  const { create, say, recorded, ask, team, later, path } = await talking(context);
  create();
  team().board.comment(key(1), { kind: "bot", bot: maple }, "@zoe Can it start?", later());
  const open = () => rowsIn(path, "select count(*) from user_call where done_ms is null").flat()[0];
  assert.equal(open(), 1);
  recorded(1, say("ONE-1 yes"));
  assert.equal(open(), 1);
  ask(1, { kind: "unapprove" });
  recorded(1, say("yes"));
  assert.equal(open(), 1);
  ask(1, { kind: "confirmApproval", change: team().board.card(key(1))?.waitingApproval?.change ?? 0 });
  assert.equal(open(), 0);
});

test("only the user gives the permission, no other one has it, and it leaves with the bot and in a restored copy", async (context) => {
  const { team, open, path, root, restart } = await place(context, { starters: [] });
  const routes = botRecorderRoutes({ setRecorder: (project, bot, isRecorder) => (project === 1 ? team().board.setRecorder(bot, isRecorder, 5) : "notFound") });
  const post = (id: string, body: unknown) => routes[0]?.answer({ parameters: { id }, body } as never) as { readonly status: number };
  const has = (bot: number, from = team()) => from.board.permissions(bot)?.isRecorder;
  [team().board.setManager, team().board.setOperator, team().board.setOrganizer].forEach((give) => give(maple, true, 1));
  team().board.setStarter(maple, true, 1);
  assert.equal(has(maple), false);
  assert.deepEqual([post("1", { project: 1, isRecorder: true }).status, post("1", { project: 2, isRecorder: true }).status, post("1", { project: 1 }).status], [204, 404, 400]);
  assert.equal(post("2", { project: 1, isRecorder: true }).status, 204);
  await restart();
  assert.deepEqual([has(maple), has(biscuit), has(cedar)], [true, true, false]);
  team().store.removeBot(biscuit, 9);
  assert.deepEqual(rowsIn(path, "select bot from permission where name = 'record approvals'"), [[maple]]);
  assert.equal((await team().store.copyDaily("2026-12-26")).kind, "made");
  const copy = join(root, "restored");
  mkdirSync(copy, { mode: 0o700 });
  copyFileSync(join(root, "team", "copies", "team-2026-12-26.db"), join(copy, "team.db"));
  assert.equal(has(maple, await open(undefined, copy)), false);
});

test("an update keeps the permissions and gives the new one to nobody", async (context) => {
  const all = readMigrations();
  const at = all.findIndex(({ sql }) => sql.includes("create table user_approval"));
  const { team, open, path } = await place(context, { migrations: all.slice(0, at) }).catch(() => assert.fail("the old schema doesn't open with this code"));
  const before = rowsIn(path, "select bot, name, given_ms from permission");
  await team().close();
  await open(all);
  assert.deepEqual(rowsIn(path, "select bot, name, given_ms from permission"), before);
});

test("the commands list what the user wrote, record it, and say what is missing", async (context) => {
  const team = await teamIn(context);
  writeIn(team.path, sessions);
  team.board.setRecorder(1, true, 1);
  const board = createBoard(team.board, () => 1000);
  const create = () => board.create(user, { project: 1, title: "Example", details: "", doneWhen: "", priority: null, cardKind: null, bot: 2, ideaOf: null });
  [create, create].forEach((each) => each());
  const say = (text: string, at: number) => {
    const saved = team.queue.saveUserMessage({ request: crypto.randomUUID(), project: 1, to: [1], text }, at);
    const id = saved.kind === "saved" ? saved.message : 0;
    writeIn(team.path, `insert into mark (text, delivery, kind, sending_ms, arrived_ms) select 'm' || id, id, 'message', 1, 2 from delivery where message = ${id}; update delivery set state = 'finished', session = 1, mark = 'm' || id, sending_ms = 1, arrived_ms = 2, ended_ms = 3 where message = ${id}`);
  };
  say("ONE-1, yes", 2000);
  say("yes", 3000);
  const run = (...words: string[]) => runAs(team, "t1", words);
  assert.equal((await run("message", "from-user")).output, '2  1970-01-01T00:00:03.000Z  "yes"\n1  1970-01-01T00:00:02.000Z  "ONE-1, yes"\n');
  assert.match((await run("message", "from-user", "--room", "plans")).errors, /^You aren't in a room with this name/);
  assert.equal((await run("message", "from-user", "--rooms", "plans")).code, 2);
  assert.equal((await run("board", "record-approval", "ONE-1", "--version", "1", "--message", "1")).output, "The approval of the user is recorded on ONE-1, in version 2. Another bot or the user starts the card.\n");
  assert.equal(
    (await run("board", "record-approval", "ONE-2", "--version", "1", "--message", "2")).output,
    "The words are recorded on ONE-2, in version 2, but they don't approve it until the user confirms them on the page. Neither the message nor the question before it is only about this card. Ask again with the key of this card, and of no other, in the question.\n",
  );
  const [first, second] = [(await run("board", "show", "ONE-1")).output, (await run("board", "show", "ONE-2")).output];
  assert.match(first, /Approved: by user, .*\n  Recorded by ant, from message 1 of the user, 1970-01-01 00:00:\n    \| ONE-1, yes\n  There was no question before it\.\n/);
  assert.match(first, /ant recorded an approval of the user/);
  assert.match(second, /Approved: no\nAn approval waits for the user to confirm it\. Until then it doesn't count:\n  Recorded by ant/);
  assert.match((await run("board", "record-approval", "ONE-2", "--version", "2", "--message", "1")).errors, /ONE-2, ONE-1\. Nothing was saved\.\n$/);
  assert.match((await runAs(team, "t2", ["board", "record-approval", "ONE-2", "--version", "2", "--message", "1"])).errors, /doesn't have the permission to record approvals/);
  assert.equal((await run("board", "record-approval", "ONE-2", "--version", "2", "--message", "1", "--reason", "he said yes")).code, 2, "no option takes words");
});
