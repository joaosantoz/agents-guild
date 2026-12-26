import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { reasonTexts as savedReasons } from "../server/core/ports/deliveries.ts";
import type { SavedTroubles, UserCall } from "../server/core/ports/inbox.ts";
import { createInboxLines, linesOf, longestShown, type TeamSeen } from "../server/core/team/inbox-lines.ts";
import type { BotQueue } from "../server/core/team/team-queue.ts";
import { endedText } from "../server/core/team/wait-text.ts";
import { createInboxReader } from "../server/http/inbox.ts";
import { noLook, noModel, nothingSaid } from "./models.ts";
import { deliveringWorld, failed, interrupted } from "./delivering-world.ts";

const minute = 60_000;
const nothing: SavedTroubles = { ended: [], off: [], pairs: [], longWaits: [] };
type OpenDelivery = BotQueue["deliveries"][number];
type Given = Parameters<typeof linesOf>[0];

const bot = (id: number, name = `bot${id}`, kind: "ready" | "asking" = "ready"): TeamSeen["bots"][number] => ({ id, project: 1, name, agent: "claude", folder: "/t", description: "", descriptionVersion: 1, descriptionChange: null, lookChange: null, lead: { version: 1, bot: null, removed: null }, leadChange: null, look: noLook, state: { kind }, address: `t${id}`, background: { kind: "notKnown" }, model: noModel, ...nothingSaid, oldTerminal: null });
const open = (id: number, changes: Partial<OpenDelivery>): OpenDelivery => ({ id, state: "waiting", createdAtMilliseconds: id, waitsBecause: null, ...changes }) as OpenDelivery;
const queueOf = (changes: Partial<BotQueue>): BotQueue => ({ bot: 1, waiting: 0, deliveries: [], box: null, stoppedByFailures: null, ...changes });
const box: BotQueue["box"] = { because: "typed text", address: "t1", createdAtMilliseconds: 1, seen: "x" };
const waiting = (waitsBecause: OpenDelivery["waitsBecause"]) => queueOf({ waiting: 1, deliveries: [open(8, { waitsBecause })] });
const late = (...deliveries: readonly number[]) => ({ ...nothing, longWaits: deliveries.map((delivery) => ({ bot: 1, delivery, sinceMilliseconds: 8 })) });
const ended = (delivery: number, changes: Partial<SavedTroubles["ended"][number]> = {}): SavedTroubles["ended"][number] => ({ bot: 1, delivery, room: null, message: null, state: "interrupted", wasStopped: false, reason: "why", text: "go", endedAtMilliseconds: delivery, ...changes });
const call = (id: number, changes: Partial<UserCall> = {}): UserCall => ({ id, project: 1, bot: 1, place: { kind: "chat", delivery: id }, paragraph: `@zoe ${id}`, createdAtMilliseconds: id, ...changes });
const runQuestion = (run: number, sinceMilliseconds: number) => ({ project: 1, number: run, run, question: run, bot: 1, text: "Which one?", sinceMilliseconds });
const lines = ({ queue, ...given }: Partial<Omit<Given, "team">> & { readonly queue?: BotQueue }) =>
  linesOf({ team: { bots: [bot(1), bot(2)], queue: { bots: queue ? [queue] : [] } }, calls: [], runQuestions: [], pendingChecks: [], waiting: [], endedWaits: [], troubles: nothing, questions: [], areQuestionsKnown: true, shown: ({ paragraph }) => paragraph, ...given });
const kinds = (given: Parameters<typeof lines>[0]) => lines(given).map(({ kind }) => kind);

test("an agent at a limit without an hour has one line, and none with an hour or after the end", () => {
  const limit = { agent: "claude", sinceMilliseconds: 5, untilMilliseconds: null, nextTryAtMilliseconds: 90, hasEnded: false, bots: [1, 2] };
  const of = (changes: Partial<typeof limit> | { readonly untilMilliseconds: number }) => linesOf({ team: { bots: [bot(1), bot(2)], queue: { bots: [], limits: [{ ...limit, ...changes }] } }, calls: [], runQuestions: [], pendingChecks: [], waiting: [], endedWaits: [], troubles: nothing, questions: [], areQuestionsKnown: true, shown: () => "" });
  assert.deepEqual(of({}), [{ kind: "limit", bot: 1, agent: "claude", bots: [1, 2], sinceMilliseconds: 5, nextTryAtMilliseconds: 90 }]);
  assert.deepEqual([of({ untilMilliseconds: 80 }), of({ hasEnded: true }), of({ bots: [] })], [[], [], []]);
});

test("the question about a limit has a line only when the app can't close it, and says if the limit ended", () => {
  const limit = { of: "account", model: null, moment: "waits", untilMilliseconds: 80, sinceMilliseconds: 1, triedAtMilliseconds: null } as const;
  const asking = (moment: "waits" | "soon", willClose: boolean) => lines({ queue: queueOf({ deliveries: [open(8, { state: "arrived", limit: { ...limit, moment } })] }), questions: [{ bot: 1, address: "t1", sinceMilliseconds: 2 }], willClose: () => willClose });
  const line = { kind: "question", bot: 1, address: "t1", sinceMilliseconds: 2, isKnown: true };
  assert.deepEqual([asking("waits", true), asking("waits", false), asking("soon", false)], [[], [{ ...line, limit: { untilMilliseconds: 80, hasEnded: false } }], [{ ...line, limit: { untilMilliseconds: 80, hasEnded: true } }]]);
  assert.deepEqual(lines({ questions: [{ bot: 1, address: "t1", sinceMilliseconds: 2 }], willClose: () => true }), [line]);
  const later = (willClose: boolean) => lines({ queue: queueOf({ laterLimit: limit }), questions: [{ bot: 1, address: "t1", sinceMilliseconds: 2 }], willClose: () => willClose });
  assert.deepEqual([later(true), later(false)], [[], [{ ...line, limit: { untilMilliseconds: 80, hasEnded: false } }]]);
});

test("a question has what the user wrote after it", () => {
  const written = { message: 9, atMilliseconds: 6, text: "The second", state: "inTurn" } as const;
  assert.deepEqual(lines({ runQuestions: [{ ...runQuestion(4, 5), written }] }), [{ kind: "needsUser", number: 4, run: 4, question: 4, bot: 1, text: "Which one?", sinceMilliseconds: 5, written }]);
});

test("the calls of one bot in one place are one line, with the last paragraph and the first time", () => {
  const calls = [call(1), call(2), call(3, { place: { kind: "room", room: 7, delivery: 3, message: 9 } }), call(4, { place: { kind: "card", number: 5 } }), call(5, { bot: 2 })];
  assert.deepEqual(lines({ calls }).map((line) => line.kind === "asks" && [line.bot, line.call, line.calls, line.paragraph, line.sinceMilliseconds]), [[1, 2, 2, "@zoe 2", 1], [1, 3, 1, "@zoe 3", 3], [1, 4, 1, "@zoe 4", 4], [2, 5, 1, "@zoe 5", 5]]);
});

test("each run that needs the user is one line, among the questions and the oldest first", () => {
  const shown = lines({ calls: [call(5)], runQuestions: [runQuestion(1, 9), runQuestion(2, 3)], questions: [{ bot: 1, address: "t1", sinceMilliseconds: 1 }] });
  assert.deepEqual(shown.map((line) => [line.kind, line.sinceMilliseconds]), [["needsUser", 3], ["asks", 5], ["needsUser", 9], ["question", 1]]);
  assert.deepEqual(shown[0], { kind: "needsUser", bot: 1, number: 2, run: 2, question: 2, text: "Which one?", sinceMilliseconds: 3 });
});

test("a Check that needs the user is among the questions, and not after the problems of the bots", () => {
  const check = { kind: "checkFailed", bot: 1, card: { number: 3, title: "One" }, sinceMilliseconds: 4 } as const;
  assert.deepEqual(kinds({ calls: [call(5)], pendingChecks: [check, { ...check, kind: "checkNeedsUser", sinceMilliseconds: 6 }], questions: [{ bot: 1, address: "t1", sinceMilliseconds: 1 }] }), ["checkFailed", "asks", "checkNeedsUser", "question"]);
});

test("a long paragraph is shown around the call, and not around a name that calls nobody", () => {
  const read = createInboxLines({ waits: { waiting: () => [], endedWaits: () => [] }, store: { calls: () => paragraphs.map((paragraph, index) => call(index + 1, { paragraph, place: { kind: "card", number: index } })), questions: () => [], pendingChecks: () => [], troubles: () => nothing }, user: { name: "zoe", isUserName: () => false }, isConnected: () => true, agents: () => [], now: () => 50 });
  const filler = "a ".repeat(400);
  const paragraphs = [`${filler}@Zoe can I merge?${filler}`, `Ask @zoetrope about it. ${filler}@zoe can I merge?`, `The \`@zoe\` sign. ${filler}\n${filler}@zoe can I merge?`, `@@zoe is a sign. ${filler}@zoe can I merge?`, `\`\`\`\n@zoe first ${filler}@zoe can I merge?`, `@zoe can I merge? ${filler}@zoe.b knows.`];
  const team: TeamSeen = { bots: [bot(1, "maple"), bot(2, "zoetrope"), bot(3, "zoe.b")], queue: { bots: [] } };
  const first = read(team).lines;
  assert.equal(first.length, 6);
  first.forEach((line) => assert.ok(line.kind === "asks" && /@zoe can I merge\?/i.test(line.paragraph) && line.paragraph.length <= longestShown + 2, JSON.stringify(line)));
  assert.deepEqual(read(team).lines, first);
});

test("the interrupted message, the session that it holds and the wait that comes from it are one line", () => {
  const queue = queueOf({ waiting: 1, box, deliveries: [open(8, { waitsBecause: { kind: "boxMayHaveText", because: "stopped" } })] });
  const [line, ...others] = lines({ queue, troubles: { ...nothing, ended: [ended(3)], longWaits: [{ bot: 1, delivery: 8, sinceMilliseconds: 8 }] } });
  assert.deepEqual(others, []);
  assert.deepEqual(line, { kind: "stopped", bot: 1, sinceMilliseconds: 3, inDoubt: [], interrupted: [{ delivery: 3, room: null, message: null, reason: "why", text: "go" }], box, waiting: 1 });
});

test("an interrupted or failed message keeps the number that it has in its room", () => {
  const place = { room: 7, message: 9 };
  const [stopped, broken] = lines({ troubles: { ...nothing, ended: [ended(3, place), ended(4, { ...place, state: "failed" })] } });
  assert.ok(stopped?.kind === "stopped" && broken?.kind === "failed");
  assert.deepEqual([...stopped.interrupted, ...broken.failures].map(({ delivery, room, message }) => ({ delivery, room, message })), [{ delivery: 3, ...place }, { delivery: 4, ...place }]);
});

test("an Esc in the terminal counts while a message waits for the box that it holds, and text in the box when a message waits", () => {
  const stopped = { ...nothing, ended: [ended(3, { wasStopped: true, reason: savedReasons.stopped })] };
  assert.deepEqual([kinds({ troubles: stopped }), kinds({ troubles: stopped, queue: queueOf({ waiting: 1, deliveries: [open(8, {})] }) })], [[], []]);
  const line = (because: "stopped" | "typed text") => lines({ troubles: stopped, queue: queueOf({ box: { ...box, because }, waiting: 1, deliveries: [open(8, {})] }) })[0];
  assert.deepEqual((["stopped", "typed text"] as const).map(line).map((one) => one?.kind === "stopped" && one.interrupted.length), [1, 0]);
  assert.deepEqual(kinds({ troubles: stopped, queue: queueOf({ box: { ...box, because: "stopped" } }) }), []);
  assert.deepEqual([kinds({ queue: queueOf({ box }) }), kinds({ queue: queueOf({ box, waiting: 1, deliveries: [open(8, {})] }) })], [[], ["stopped"]]);
});

test("a message stopped with Stop never has a line, and the box that it holds has one, since the first message that waits", () => {
  const byStop = ended(3, { wasStopped: true, reason: savedReasons.stoppedByUser });
  const queue = queueOf({ box: { ...box, because: "stopped" }, waiting: 2, deliveries: [open(8, {}), open(9, {})] });
  const seen = (...all: SavedTroubles["ended"]) => lines({ troubles: { ...nothing, ended: all }, queue }).map((line) => line.kind === "stopped" && [line.sinceMilliseconds, line.interrupted.map(({ delivery }) => delivery), line.box?.because, line.waiting]);
  assert.deepEqual(seen(byStop), [[8, [], "stopped", 2]]);
  assert.deepEqual(kinds({ troubles: { ...nothing, ended: [byStop] } }), []);
  assert.deepEqual(seen(byStop, ended(4, { wasStopped: true, reason: savedReasons.stopped }), ended(5, { reason: savedReasons.terminalEnded })), [[4, [4, 5], "stopped", 2]]);
});

test("the old terminal of a bot is one line, since the copy was restored, which also tells why the messages wait", () => {
  const old = { address: "t7", createdAtMilliseconds: 3, restoredAtMilliseconds: 5 };
  const queue = queueOf({ waiting: 1, deliveries: [open(8, { waitsBecause: { kind: "botStarting" } })] });
  const seen = (oldTerminal: typeof old | null) => linesOf({ team: { bots: [{ ...bot(1), oldTerminal }, bot(2)], queue: { bots: [queue] } }, calls: [], runQuestions: [], pendingChecks: [], waiting: [], endedWaits: [], troubles: late(8), questions: [], areQuestionsKnown: true, shown: () => "" });
  assert.deepEqual(seen(old), [{ kind: "oldTerminal", bot: 1, sinceMilliseconds: 5, address: "t7", createdAtMilliseconds: 3 }]);
  assert.deepEqual(seen(null).map(({ kind }) => kind), ["waits"]);
});

test("a message in doubt has a line, since it was written", () => {
  const [line] = lines({ queue: queueOf({ box, deliveries: [open(4, { state: "unconfirmed" })] }) });
  assert.ok(line?.kind === "stopped");
  assert.deepEqual([line.inDoubt, line.sinceMilliseconds, line.box], [[4], 4, box]);
});

test("the failures of a bot are one line, which goes up when they stopped the bot", () => {
  const troubles = { ...nothing, ended: [ended(3, { state: "failed" }), ended(5, { state: "failed" })], pairs: [{ bot: 2, other: 1, sinceMilliseconds: 1 }] };
  assert.deepEqual(lines({ troubles }).map((line) => [line.kind, line.kind === "failed" && line.failures.length]), [["pair", false], ["failed", 2]]);
  assert.deepEqual(kinds({ troubles, queue: queueOf({ stoppedByFailures: { lastFailureAtMilliseconds: 5 } }) }), ["failed", "pair"]);
});

test("a long wait has its own line only when no other line tells its reason", () => {
  const question = [{ bot: 1, address: "t1", sinceMilliseconds: 2 }];
  const [line] = lines({ troubles: late(8), queue: waiting({ kind: "unknownStatus" }) });
  assert.deepEqual(line, { kind: "waits", bot: 1, sinceMilliseconds: 8, messages: 1, why: "its state isn't known" });
  assert.deepEqual(kinds({ troubles: late(8), queue: waiting({ kind: "questionOpen" }), questions: question }), ["question"]);
  assert.deepEqual(kinds({ troubles: late(8), queue: waiting({ kind: "unknownStatus" }), questions: question }), ["question", "waits"]);
  const pairs = [{ bot: 2, other: 1, sinceMilliseconds: 1 }];
  assert.deepEqual(kinds({ troubles: { ...late(8), pairs }, queue: waiting({ kind: "pairHeld", sinceMilliseconds: 1 }) }), ["pair"]);
  assert.deepEqual(kinds({ troubles: { ...late(8), ended: [ended(3, { state: "failed" })] }, queue: waiting({ kind: "twoFailedTurns" }) }), ["failed"]);
});

const whyWaits = (kind: "working" | "inAnotherTurn" | "botStarting", hasEnded: boolean) => lines({ troubles: late(8), queue: waiting({ kind }), hasEnded: (id) => hasEnded && id === 1 }).map((line) => line.kind === "waits" && line.why);

test("a long wait for a bot whose turn ended says so, and any other reason stays", () => {
  assert.deepEqual([whyWaits("working", true), whyWaits("inAnotherTurn", true)], [[endedText], [endedText]]);
  assert.deepEqual([whyWaits("working", false), whyWaits("botStarting", true)], [["it is working"], ["it is starting"]]);
});

test("messages that the queue doesn't list have the reason of the bot, and never the reason of another message", () => {
  const held = queueOf({ box, waiting: 2, deliveries: [open(8, { waitsBecause: { kind: "boxMayHaveText", because: "stopped" } })] });
  assert.deepEqual(kinds({ troubles: late(8, 9), queue: held }), ["stopped"]);
  const pair = queueOf({ waiting: 2, deliveries: [open(8, { waitsBecause: { kind: "pairHeld", sinceMilliseconds: 1 } })] });
  const shown = lines({ troubles: { ...late(8, 9), pairs: [{ bot: 1, other: 2, sinceMilliseconds: 1 }] }, queue: pair });
  assert.deepEqual(shown.map((line) => [line.kind, line.kind === "waits" && [line.messages, line.why]]), [["pair", false], ["waits", [1, "other messages go first"]]]);
});

test("what calls the user comes first, then what stops a bot, each from the oldest", () => {
  const troubles: SavedTroubles = { ...nothing, off: [{ bot: 2, reason: "terminal closed", sinceMilliseconds: 6 }], ended: [ended(1, { state: "failed" }), ended(4)] };
  assert.deepEqual(kinds({ troubles, calls: [call(9)] }), ["asks", "stopped", "off", "failed"]);
});

test("without hc the open questions stay, marked as not known now, and after a restart none is claimed", () => {
  const link = { isConnected: true };
  const store = { calls: () => [], questions: () => [], pendingChecks: () => [], troubles: () => nothing };
  const asking: TeamSeen = { bots: [bot(1, "Zoe", "asking")], queue: { bots: [] } };
  const without: TeamSeen = { bots: [bot(1, "Zoe")], queue: { bots: [] } };
  const reader = () => createInboxLines({ store, waits: { waiting: () => [], endedWaits: () => [] }, user: { name: "zoe", isUserName: (name) => name.toLowerCase() === "zoe" }, isConnected: () => link.isConnected, agents: () => [{ address: "t1", statusChangedAtMilliseconds: 40 }], now: () => 50 });
  const read = reader();
  const known = { kind: "question", bot: 1, address: "t1", sinceMilliseconds: 40, isKnown: true };
  assert.deepEqual(read(asking), { lines: [known], areQuestionsKnown: true, botsWithNameOfUser: [1] });
  link.isConnected = false;
  assert.deepEqual(read(without).lines, [{ ...known, isKnown: false }]);
  assert.deepEqual([reader()(without).lines, reader()(without).areQuestionsKnown], [[], false]);
  link.isConnected = true;
  assert.deepEqual(read(without).lines, []);
});

async function savedWorld(context: TestContext) {
  const world = await deliveringWorld(context);
  const troubles = () => world.team().inbox.troubles(world.clock.now);
  const end = async (receiver: number, turn: typeof interrupted) => {
    await world.look(receiver);
    world.receives(receiver);
    world.tell(receiver, turn);
    world.status(receiver, "done");
    await world.look(receiver);
    await world.advance(5000);
  };
  return { ...world, troubles, end };
}

test("an interrupted message of the user is a trouble until Done, and one between two bots isn't", async (context) => {
  const world = await savedWorld(context);
  world.fromUser("one", 1);
  world.fromBot(1, 2, "two");
  await world.end(1, interrupted);
  await world.end(2, interrupted);
  assert.deepEqual(world.states().slice(0, 2), ["interrupted", "interrupted"]);
  assert.deepEqual(world.troubles().ended.map(({ delivery, state, text }) => [delivery, state, text]), [[1, "interrupted", "one"]]);
  world.team().inbox.closeDelivery(1, world.clock.now);
  assert.deepEqual(world.troubles().ended, []);
});

test("a failed message is a trouble, except when the user gave up or the bot was removed", async (context) => {
  const world = await savedWorld(context);
  world.fromUser("one", 1);
  await world.end(1, failed(false));
  world.write("update delivery set state = 'failed', ended_ms = 5, reason = 'the model refused it three times'");
  assert.equal(world.troubles().ended.length, 1);
  const { reasonTexts } = await import("../server/core/ports/deliveries.ts");
  world.write(`update delivery set reason = '${reasonTexts.gaveUp.replaceAll("'", "''")}'`);
  assert.deepEqual(world.troubles().ended, []);
  world.write("update delivery set reason = 'the user archived the bot'");
  assert.deepEqual(world.troubles().ended, []);
  world.write("update delivery set reason = null");
  assert.equal(world.troubles().ended.length, 1);
  world.write("update bot set removed_ms = 9, is_on = 0 where id = 1");
  assert.deepEqual(world.troubles().ended, []);
});

test("a bot that the server turned off is a trouble, and one that the user turned off isn't", async (context) => {
  const world = await savedWorld(context);
  world.write("update bot set is_on = 0, off_reason = 'terminal closed' where id = 1");
  world.write("update bot set is_on = 0 where id = 2");
  assert.deepEqual(world.troubles().off.map(({ bot: id, reason }) => [id, reason]), [[1, "terminal closed"]]);
  world.write("update bot set is_on = 0, pinned_ms = null, archived_ms = 5 where id = 1");
  assert.deepEqual(world.troubles().off, []);
});

test("a stop leaves for good when the user says that the box is empty, or when the session ends", async (context) => {
  const world = await savedWorld(context);
  const stop = async (receiver: number) => {
    world.fromUser("one", receiver);
    await world.end(receiver, interrupted);
  };
  await stop(1);
  await stop(2);
  world.write("update delivery set reason = 'stopped' where state = 'interrupted'");
  assert.deepEqual(world.troubles().ended.map(({ bot: id, wasStopped }) => [id, wasStopped]), [[1, true], [2, true]]);
  world.team().queue.emptyBox(Number(world.rows("select id from session where bot = 1").flat()[0]));
  assert.deepEqual(world.troubles().ended.map(({ bot: id }) => id), [2]);
  world.write("update session set ended_ms = 9 where bot = 2");
  assert.deepEqual(world.troubles().ended, []);
});

test("saying that the box is empty doesn't close a message that was interrupted by itself", async (context) => {
  const world = await savedWorld(context);
  world.fromUser("one", 1);
  await world.end(1, interrupted);
  world.write("update delivery set reason = 'the turn has no end'");
  world.team().queue.emptyBox(1);
  assert.equal(world.troubles().ended.length, 1);
});

test("a call of a bot that is interrupted in a room is a trouble, because nobody is told there", async (context) => {
  const world = await savedWorld(context);
  world.fromBot(1, 2, "two");
  await world.end(2, interrupted);
  assert.deepEqual(world.troubles().ended, []);
  world.write("insert into room (id, project, name, created_ms) values (7, 1, 'plans', 1); update delivery set room = 7 where id = 1");
  assert.deepEqual(world.troubles().ended.map(({ delivery, room }) => [delivery, room]), [[1, 7]]);
});

test("a held pair is a trouble until it is released or one of the bots is removed", async (context) => {
  const world = await savedWorld(context);
  world.write("insert into pair_hold (first_bot, second_bot, held_ms) values (1, 2, 5), (2, 3, 6)");
  assert.deepEqual(world.troubles().pairs, [{ bot: 1, other: 2, sinceMilliseconds: 5 }, { bot: 2, other: 3, sinceMilliseconds: 6 }]);
  world.team().queue.releasePair(1, 2, 5, 9);
  assert.deepEqual(world.troubles().pairs.map(({ other }) => other), [3]);
  world.write("update bot set removed_ms = 9, is_on = 0 where id = 3");
  assert.deepEqual(world.troubles().pairs, []);
});

test("25 messages that wait for the box are one line", async (context) => {
  const world = await savedWorld(context);
  world.followWaits();
  world.typed.add(world.terminalOf(1));
  Array.from({ length: 25 }, (_, index) => world.fromUser(`message ${index}`, 1));
  await world.look(1);
  await world.advance(17 * minute);
  const read = createInboxLines({ store: world.team().inbox, waits: world.team().waits, user: null, isConnected: () => true, agents: () => [], now: () => world.clock.now });
  assert.deepEqual(read({ bots: [bot(1)], queue: world.queue().view() }).lines.map((line) => [line.kind, line.kind === "stopped" && line.waiting]), [["stopped", 25]]);
  assert.equal(world.troubles().longWaits.length, 25);
});

test("a wait enters at 15 minutes, leaves when it ends, and the page hears of both", async (context) => {
  const world = await savedWorld(context);
  world.followWaits();
  world.typed.add(world.terminalOf(1));
  world.fromUser("one", 1);
  await world.look(1);
  await world.advance(15 * minute);
  assert.deepEqual([world.troubles().longWaits.length, world.lates()], [0, 0]);
  await world.advance(minute);
  assert.deepEqual([world.troubles().longWaits.map(({ delivery }) => delivery), world.lates()], [[1], 1]);
  await world.advance(5 * minute);
  assert.equal(world.lates(), 1);
  world.status(1, "working");
  world.typed.delete(world.terminalOf(1));
  await world.advance(minute);
  assert.deepEqual([world.troubles().longWaits, world.lates()], [[], 2]);
});

test("an Inbox that can't be read is null, and the log says it once", () => {
  const log: string[] = [];
  const read = createInboxReader(() => assert.fail("broken"), (text) => void log.push(text));
  const team: TeamSeen = { bots: [], queue: { bots: [] } };
  assert.deepEqual([read(team), read(team), read(null)], [null, null, null]);
  assert.deepEqual(log, ["The Inbox can't be read: broken"]);
});
