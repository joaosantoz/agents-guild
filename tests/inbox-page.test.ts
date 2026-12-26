import assert from "node:assert/strict";
import test from "node:test";
import type { InboxLineView } from "../contract/inbox.ts";
import type { LastWords } from "../contract/work.ts";
import type { BotQueue, OpenDelivery } from "../contract/queue.ts";
import type { RoomView } from "../contract/rooms.ts";
import type { BotView } from "../contract/team.ts";
import { inboxNotices, type Known, mostItems, pageTitle, type ShownLine, partsOf, shownLines } from "../web/inbox/lines.ts";
import { inboxName, inboxNumber, waitsText } from "../web/inbox/waits.ts";
import { createRoomModel } from "../web/rooms/model.ts";
import { roomRequests } from "../web/rooms/requests.ts";
import { closeMessages } from "../web/inbox/requests.ts";
import { noLook, noModel, nothingSaid } from "./models.ts";

const now = new Date(2026, 0, 5, 14, 0).getTime();
const bot = (id: number, name: string, changes: Partial<BotView> = {}): BotView => ({ id, project: 1, name, agent: "claude", folder: "/t", description: "", descriptionVersion: 1, descriptionChange: null, lookChange: null, lead: { version: 1, bot: null, removed: null }, leadChange: null, look: noLook, state: { kind: "ready" }, address: `t${id}`, background: { kind: "notKnown" }, model: noModel, ...nothingSaid, oldTerminal: null, ...changes });
const room: RoomView = { id: 7, project: 1, name: "plans", members: [1, 2], lastMessage: 1, lastLine: null, lastCall: 1, openCalls: [], turns: [], lastThreadMessage: 0, openThreads: [] };
const knownWith = (changes: Partial<Known["team"]> = {}): Known => ({
  now,
  rooms: [room],
  team: { kind: "ready", id: "team", projects: [{ id: 1, name: "one", cardPrefix: "ONE" }], agents: [], categories: [], categoryChanges: [], bots: [bot(1, "maple"), bot(2, "pebble")], failedCopy: null, isGuildClosed: false, leftOver: [], queue: { pause: null, bots: [] }, restores: [], ...changes },
});
const view = (...lines: readonly InboxLineView[]) => ({ lines, areQuestionsKnown: true, botsWithNameOfUser: [] });
const show = (line: InboxLineView, known = knownWith()): ShownLine => shownLines(view(line), known)[0] ?? assert.fail("the line isn't shown");
const ended = (delivery: number, inRoom: number | null = null) => ({ delivery, room: inRoom, message: inRoom === null ? null : 1, reason: "why", text: `text ${delivery}` });
const base = { bot: 1, sinceMilliseconds: now } as const;
const asks = { ...base, kind: "asks", call: 4, calls: 1, paragraph: "@zoe look", place: { kind: "chat", delivery: 1 } } as const;
const box = { because: "stopped", address: "t1", createdAtMilliseconds: 3, seen: "x" } as const;

function server(refusedPath = "") {
  const asked: { readonly path: string; readonly body: unknown }[] = [];
  const ask = async (path: string, body?: unknown) => {
    asked.push({ path, body });
    return path === refusedPath ? Response.json({ error: { code: "no", message: "No." } }, { status: 409 }) : new Response(null, { status: 204 });
  };
  return { asked, ask };
}

async function press(actions: ShownLine["actions"], text: string) {
  const { asked, ask } = server();
  const action = actions.find((one) => one.text === text) ?? assert.fail(`there is no ${text}`);
  assert.deepEqual(await action.send(ask), { kind: "done", answer: null });
  return { path: asked[0]?.path, body: asked[0]?.body, warning: action.question?.warning ?? null };
}

test("a call says the bot, the place and since when, and Done closes the one that is shown", async () => {
  const line = show({ ...asks, calls: 3 });
  assert.deepEqual([line.bot, line.state, line.text, line.place, line.notes], ["maple", "Asks you", "@zoe look", { kind: "conversation", bot: 1, target: { delivery: 1, what: "answer" } }, ["The last of 3 questions here."]]);
  assert.match(line.details, /^one · since 14:00/);
  assert.deepEqual(await press(line.actions, "Done"), { path: "/api/team/inbox/calls/4/done", body: {}, warning: null });
});

test("a call on a card opens the card, and one in a room opens the room", () => {
  const card = show({ ...asks, place: { kind: "card", number: 5 } });
  assert.deepEqual([card.state, card.place], ["Asks you on ONE-5", { kind: "card", project: 1, number: 5 }]);
  const run = show({ ...base, kind: "needsUser", number: 5, run: 2, question: 3, text: "Which one?" });
  assert.deepEqual([run.state, run.text, run.place, run.placeText, run.asked], [card.state, "Which one?", { ...card.place, isToAnswer: true }, "Answer", { bot: 1, project: 1, number: 5 }]);
  assert.deepEqual([run.notes, run.isStart], [[], false]);
  const inRoom = show({ ...asks, place: { kind: "room", room: 7, delivery: 1, message: 41 } });
  assert.deepEqual([inRoom.state, inRoom.place, inRoom.notes], ["Asks you in plans", { kind: "room", room: 7, message: 41 }, []]);
  assert.equal(inRoom.placeText, "Open plans");
  assert.equal(show({ ...asks, place: { kind: "room", room: 9, delivery: 1, message: 41 } }).state, "Asks you in a room");
});

const silent = (lastWords?: LastWords) => show({ ...base, kind: "needsUser", number: 5, run: 2, question: 3, text: null, ...(lastWords && { lastWords }) });

test("a run that ended without a result says so with the start of the last words, as plain text in one line", () => {
  const words = { kind: "written", text: "The tests **passed**.\n\n<img src=x> I wait", atMilliseconds: 1, isCut: false } as const;
  const line = silent(words);
  assert.deepEqual([line.state, line.text, line.notes, line.isStart, line.place], ["Ended without a result on ONE-5", "Its last words: The tests passed. <img src=x> I wait", [], true, { kind: "card", project: 1, number: 5, isToAnswer: true }]);
  assert.equal(silent({ ...words, isCut: true }).text, "Its last words: The tests passed. <img src=x> I wait…");
  assert.deepEqual([silent({ kind: "nothing" }).text, silent({ kind: "notReadable" }).text, silent().text], ["It wrote nothing before it ended.", "Its last words can't be read now.", "Its last words can't be read now."]);
});

test("a question that was answered in the conversation goes on from its line, once, and not while the bot is off", async () => {
  const asksOnCard = { ...base, kind: "needsUser", number: 5, run: 2, question: 81, text: "Which one?" } as const;
  const [action = assert.fail()] = show(asksOnCard).actions;
  assert.deepEqual([action.text, action.done, action.question], ["I already answered", "maple goes on with ONE-5.", null]);
  const bodies: unknown[] = [];
  const answers = [() => Promise.reject(new Error("lost")), async () => Response.json({ error: { code: "result_waits", message: "Newer." } }, { status: 409 }), async () => Response.json({ error: { code: "question_closed", message: "Closed." } }, { status: 409 })];
  const ask = async (path: string, body?: unknown) => {
    assert.equal(path, "/api/board/1/cards/5/answer");
    bodies.push(body);
    return answers[bodies.length - 1]?.() ?? assert.fail();
  };
  const said = [await action.send(ask), await show(asksOnCard).actions[0]?.send(ask), await action.send(ask)];
  assert.deepEqual(said.map((sent) => (sent?.kind === "refused" ? sent.refusal.message : sent?.kind)), ["The server didn't answer. It is safe to try again.", "Newer.", "done"]);
  assert.deepEqual([bodies[1], bodies[2]], [bodies[0], bodies[0]]);
  const off = { kind: "off", reason: null, sinceMilliseconds: null } as unknown as BotView["state"];
  assert.deepEqual(show(asksOnCard, knownWith({ bots: [bot(1, "maple", { state: off })] })).actions, []);
});

test("a question far back in a room opens the room at the question, with what came before and after it", async () => {
  const { place } = show({ ...asks, place: { kind: "room", room: 7, delivery: 1, message: 41 } });
  assert.ok(place?.kind === "room" && place.message !== null);
  const messages = Array.from({ length: 400 }, (_, index) => ({ id: index + 1, atMilliseconds: 0, author: { kind: "user", name: null }, text: "x", calls: [] }));
  const ask = async (path: string) => {
    const { pathname, searchParams } = new URL(path, "http://x");
    assert.equal(pathname, "/api/rooms/7/messages");
    const [before, after] = [Number(searchParams.get("before")), Number(searchParams.get("after"))];
    const part = before ? messages.filter(({ id }) => id < before).slice(-50) : messages.filter(({ id }) => id > after).slice(0, 50);
    return Response.json({ messages: part, hasMore: before ? part[0]?.id !== 1 : part.at(-1)?.id !== 400 });
  };
  const model = createRoomModel(roomRequests(ask).messages, (value) => ({ value }));
  assert.equal(await model.find(place.room, place.message), "shown");
  const { messages: shown = [], hasNewer } = model.history.value ?? {};
  assert.deepEqual([shown[0]?.id, shown.at(-1)?.id, hasNewer], [1, 90, true]);
});

test("an old terminal says why the bot can't turn on, opens it, and closes the one that the user saw after a question", async () => {
  const line = show({ ...base, kind: "oldTerminal", address: "t9", createdAtMilliseconds: 3 });
  assert.deepEqual([line.state, line.place, line.placeText], ["Old terminal open", { kind: "terminal", address: "t9" }, "Open terminal"]);
  assert.match(line.actions[0]?.question?.title ?? "", /old terminal of maple/);
  assert.deepEqual(await press(line.actions, "Close…"), { path: "/api/team/bots/1/close-old-terminal", body: { address: "t9", createdAtMilliseconds: 3 }, warning: { closes: "t9" } });
  assert.match(line.notes.join(), /before the copy was restored\. While it is open, maple can't turn on/);
});

test("the calls of one bot in two places are two rows of the list", () => {
  const places = [{ kind: "chat", delivery: 1 }, { kind: "room", room: 7, delivery: 2, message: 42 }, { kind: "room", room: 8, delivery: 3, message: 43 }, { kind: "room", room: 7, thread: 41, delivery: 4, message: 44 }, { kind: "room", room: 7, thread: 42, delivery: 5, message: 45 }, { kind: "card", number: 7 }] as const;
  const keys = shownLines(view(...places.map((place) => ({ ...asks, place })), { ...base, kind: "pair", other: 2 }, { ...base, kind: "pair", other: 3 }), knownWith()).map(({ key }) => key);
  assert.equal(new Set(keys).size, 8);
});

test("an open question opens the terminal, has no Done, and says when it isn't known now", () => {
  const question = { ...base, kind: "question", address: "t9", isKnown: true } as const;
  const line = show(question);
  assert.deepEqual([line.place, line.actions, line.notes], [{ kind: "terminal", address: "t9" }, [], ["Answer in its terminal."]]);
  assert.match(show({ ...question, isKnown: false }).notes[0] ?? "", /may be answered already/);
});

test("a question about a limit says until when, and that the limit ended", () => {
  const question = { ...base, kind: "question", address: "t9", isKnown: true } as const;
  const notes = (untilMilliseconds: number | null, hasEnded: boolean) => show({ ...question, limit: { untilMilliseconds, hasEnded } }).notes[0] ?? "";
  assert.match(notes(1, false), /^Claude Code asks what to do until .+\. Choose to wait there, and maple goes on by itself\.$/);
  assert.match(notes(1, true), /^The limit ended at\s.+, but maple still has a question open about it\. Answer in its terminal, and it goes on\.$/);
  assert.match(notes(null, false), /^Claude Code asks what to do\. /);
  assert.equal(show({ ...question, limit: { untilMilliseconds: 1, hasEnded: false } }).state, "Needs you");
});

test("a bot that the app turned off says why, and Turn on starts it", async () => {
  const line = show({ ...base, kind: "off", reason: "terminal closed" }, knownWith({ bots: [bot(1, "maple", { state: { kind: "off", reason: "terminal closed" } })] }));
  assert.deepEqual(line.notes, ["Its terminal was closed."]);
  assert.equal((await press(line.actions, "Turn on")).path, "/api/team/bots/1/start");
});

test("a bot that another one stopped says who did it and why, and Turn on starts it", async () => {
  const stoppedBy = { order: 1, bot: 2, name: "walter", reason: "It deletes files", atMilliseconds: 1 };
  const line = show({ ...base, kind: "off", reason: "stopped by a bot", waiting: { cards: 0, messages: 1, rooms: 0 } }, knownWith({ bots: [bot(1, "maple", { state: { kind: "off", reason: "stopped by a bot", stoppedBy } })] }));
  assert.deepEqual([line.state, line.tone, line.text, line.notes], ["Turned off by walter", "review", "It deletes files", ["1 message waits for maple."]]);
  assert.deepEqual((({ path, body }) => [path, body])(await press(line.actions, "Keep it off")), ["/api/team/bots/1/keep-off", { order: 1 }]);
  assert.equal((await press(line.actions, "Turn on")).path, "/api/team/bots/1/start");
});

test("a bot that another one stopped isn't said to be turned off by the app", () => {
  const line = show({ ...base, kind: "off", reason: "stopped by a bot" }, knownWith({ bots: [bot(1, "maple", { state: { kind: "off", reason: "stopped by a bot" } })] }));
  assert.deepEqual([line.state, line.notes], ["Turned off by another bot", ["Another bot turned it off."]]);
});

test("a bot that needs a choice has the way to it in the Inbox, and never Turn on", () => {
  const [notChosen, notOpened] = (["conversation not chosen", "conversation not opened"] as const).map((reason) => show({ ...base, kind: "off", reason }, knownWith({ bots: [bot(1, "maple", { state: { kind: "off", reason } })] })));
  assert.ok(notChosen && notOpened);
  assert.deepEqual([notChosen.actions, notChosen.placeText, notChosen.place], [[], "Choose", { kind: "conversation", bot: 1, target: null }]);
  assert.deepEqual(notChosen.notes, ["Its folder has old conversations. Choose one, or begin a new one."]);
  assert.deepEqual([notOpened.actions, notOpened.placeText], [[], "Choose again"]);
});

test("an interrupted message is sent again after a warning, or called again in its room, and Done closes it", async () => {
  const { items } = show({ ...base, kind: "stopped", inDoubt: [], interrupted: [ended(3), ended(4, 7)], box: null, waiting: 0 });
  assert.deepEqual(items.map(({ text, note }) => [text, note]), [["text 3", "Interrupted: why"], ["text 4", "Interrupted in plans: why"]]);
  const again = await press(items[0]?.actions ?? [], "Send again…");
  assert.deepEqual([again.path, again.body], ["/api/team/inbox/deliveries/3/send-again", { mayRepeatWork: true }]);
  assert.match(String(again.warning), /do that part twice/);
  const called = await press(items[1]?.actions ?? [], "Call again…");
  assert.equal(called.path, "/api/rooms/deliveries/4/call-again");
  assert.match(String(called.warning), /do that part twice/);
  assert.equal((await press(items[1]?.actions ?? [], "Done")).path, "/api/team/inbox/deliveries/4/done");
});

test("a message in doubt has the ways out of the queue, and the held box can be freed", async () => {
  const doubt: OpenDelivery = { id: 6, message: 1, author: { kind: "user" }, roomName: null, text: "hello", createdAtMilliseconds: now, state: "unconfirmed", waitsBecause: null, reason: null, tries: 0, nextTryAtMilliseconds: null, waysOut: ["cancel", "sendAgain"] };
  const queue: BotQueue = { bot: 1, waiting: 2, deliveries: [doubt, { ...doubt, id: 8, state: "waiting" }], box, stoppedByFailures: null };
  const line = show({ ...base, kind: "stopped", inDoubt: [6], interrupted: [], box, waiting: 2 }, knownWith({ queue: { pause: null, bots: [queue] } }));
  assert.deepEqual([line.state, line.items.map(({ key }) => key), line.place], ["Not confirmed", ["doubt 6"], { kind: "terminal", address: "t1" }]);
  assert.equal(line.notes[0], "2 messages wait for this bot.");
  assert.deepEqual([line.notes[1], line.isWide], ["The message box of maple may still have the stopped message.", true]);
  assert.deepEqual(await press(line.items[0]?.actions ?? [], "Send again…"), { path: "/api/team/deliveries/6/send-again", body: { mayArriveTwice: true }, warning: "The bot may have received this message already. If it did, it receives it twice." });
  assert.equal((await press(line.items[0]?.actions ?? [], "Cancel…")).path, "/api/team/deliveries/6/cancel");
  assert.deepEqual(await press(line.actions, "The box is empty"), { path: "/api/team/bots/1/box-is-empty", body: { address: "t1", createdAtMilliseconds: 3, seen: "x" }, warning: null });
});

test("the message that the box holds is in the Inbox with what to do and its buttons", async () => {
  const held: OpenDelivery = { id: 8, message: 1, author: { kind: "user" }, roomName: null, text: "look at this", createdAtMilliseconds: now, state: "waiting", waitsBecause: { kind: "boxMayHaveText", because: "unconfirmed message" }, reason: null, tries: 0, nextTryAtMilliseconds: null, waysOut: ["cancel"] };
  const queue: BotQueue = { bot: 1, waiting: 1, deliveries: [held], box, stoppedByFailures: null };
  const line = show({ ...base, kind: "stopped", inDoubt: [], interrupted: [], box, waiting: 1 }, knownWith({ queue: { pause: null, bots: [queue] } }));
  assert.equal(line.text, "look at this");
  assert.equal(line.notes[1], "Not sent yet. Look at the terminal of maple first.");
  assert.ok(!line.notes.some((note) => note.startsWith("The message box of")), "it is said once");
  assert.deepEqual([line.placeText, line.actions.map(({ text }) => text)], ["Open terminal", ["The box is empty", "Cancel…"]]);
  assert.deepEqual(await press(line.actions, "Cancel…"), { path: "/api/team/deliveries/8/cancel", body: {}, warning: "The bot won't receive it." });
});

test("failures show the first ten, say how many more there are, and Done with all closes every one", async () => {
  const failures = Array.from({ length: mostItems + 2 }, (_, index) => ended(index + 1));
  const line = show({ ...base, kind: "failed", failures, lastFailureAtMilliseconds: 55 });
  assert.deepEqual([line.state, line.items.length, line.notes.at(-1)], ["12 messages failed", 10, "2 messages more, shown as you close these."]);
  assert.deepEqual((await press(line.actions, "Go on")).body, { lastFailureAtMilliseconds: 55 });
  const { asked, ask } = server();
  await line.actions.find(({ text }) => text === "Done with all")?.send(ask);
  assert.equal(asked.length, 12);
  assert.deepEqual(show({ ...base, kind: "failed", failures: [ended(1)], lastFailureAtMilliseconds: null }).actions, []);
});

test("Done with all stops at the first refusal and tells it", async () => {
  const { asked, ask } = server("/api/team/inbox/deliveries/2/done");
  const sent = await closeMessages(ask, [1, 2, 3]);
  assert.deepEqual([sent.kind, asked.length], ["refused", 2]);
});

test("a held pair names both bots, and Release frees the pair that is shown", async () => {
  const line = show({ ...base, kind: "pair", other: 2 });
  assert.match(line.notes[0] ?? "", /^maple and pebble wrote/);
  assert.deepEqual(await press(line.actions, "Release"), { path: "/api/team/bots/1/release-pair", body: { other: 2, heldAtMilliseconds: now }, warning: null });
});

test("a long wait says how many messages and why", () => {
  assert.deepEqual(show({ ...base, kind: "waits", messages: 1, why: "it is starting" }).notes, ["1 message to this bot can't go out: it is starting."]);
});

test("a bot that works in silence has its last step, and nothing to press", () => {
  const { state, notes, actions } = show({ ...base, kind: "silent", doing: "command" });
  assert.deepEqual([state, actions], ["Works in silence", []]);
  assert.match(notes[0] ?? "", /nothing new for 20 minutes or more\. .* it ran a command\. .* stops nothing/);
  assert.doesNotMatch(show({ ...base, kind: "silent", doing: null }).notes[0] ?? "", /last thing/);
});

test("a line of a bot that left the page's list isn't shown", () => {
  assert.deepEqual(shownLines(view({ ...asks, bot: 9 }), knownWith()), []);
});

test("the page says when questions may be missing and when a bot has the name of the user", () => {
  assert.deepEqual(inboxNotices(view(), knownWith()), []);
  const notices = inboxNotices({ lines: [], areQuestionsKnown: false, botsWithNameOfUser: [2] }, knownWith());
  assert.deepEqual([notices.length, notices[0]?.includes("may be missing"), notices[1]?.includes("The bot pebble has your name")], [2, true, true]);
});

test("the title of the tab has the number of lines, and none when nothing waits", () => {
  assert.deepEqual([pageTitle(0), pageTitle(3)], ["agents-guild", "(3) agents-guild"]);
});

test("what asks for nothing goes below what waits for the user, each in the order of the server", () => {
  const off = { kind: "off", reason: "stopped by a bot", sinceMilliseconds: now } as const;
  const inbox = view({ ...base, kind: "silent", doing: null }, asks, { ...off, bot: 1 }, { ...off, bot: 2, waiting: { cards: 1, messages: 0, rooms: 0 } }, { ...base, kind: "limit", agent: "claude", bots: [1], nextTryAtMilliseconds: null });
  const { waiting, toKnow } = partsOf(inbox, shownLines(inbox, knownWith()));
  assert.deepEqual([waiting, toKnow].map((lines) => lines.map(({ key }) => key)), [["asks 1 chat", "off 2"], ["silent 1", "off 1", "limit claude"]]);
});

test("a count says in words how many wait", () => {
  assert.deepEqual([waitsText(0), waitsText(1), waitsText(2)], [null, "1 waits for you", "2 wait for you"]);
  assert.deepEqual([inboxName(0, 0), inboxName(2, 0), inboxName(0, 3), inboxName(1, 3)], ["Inbox", "Inbox, 2 wait for you", "Inbox, 3 ended", "Inbox, 1 waits for you, 3 ended"]);
  assert.deepEqual([1, 99, 100].map(inboxNumber), ["1", "99", "99+"]);
});

const places = (line: ShownLine) => line.items.map(({ place, placeText }) => [place, placeText]);

test("a message that failed or was interrupted in a room opens the room at that message, and a removed room has no button", () => {
  const messages = [ended(1), ended(2, 7), ended(3, 9), { ...ended(4, 7), message: null }];
  const none = [null, ""];
  const expected = [none, [{ kind: "room", room: 7, message: 1 }, "Open plans"], none, none];
  assert.deepEqual(places(show({ ...base, kind: "failed", failures: messages, lastFailureAtMilliseconds: null })), expected);
  assert.deepEqual(places(show({ ...base, kind: "stopped", inDoubt: [], interrupted: messages, box: null, waiting: 0 })), expected);
});

test("an agent at its limit has its own name in the list, the bots that wait and the next try", () => {
  const line = show({ ...base, kind: "limit", agent: "claude", bots: [1, 2], nextTryAtMilliseconds: now });
  assert.deepEqual([line.bot, line.state, line.actions], ["Claude Code", "At its limit", []]);
  assert.deepEqual(line.notes.map((note) => note.replaceAll("\u202f", " ")), ["It didn't say when the limit ends. The app tries again by itself, at most every 15 minutes. Next: 14:00.", "2 bots wait: maple, pebble."]);
  const paused = show({ ...base, kind: "limit", agent: "claude", bots: [1, 2], nextTryAtMilliseconds: now }, knownWith({ queue: { pause: { sinceMilliseconds: now, because: "user", willGoOut: 0 }, bots: [] } }));
  assert.deepEqual(paused.notes, ["It didn't say when the limit ends.", "2 bots wait: maple, pebble."]);
});

test("a Check that needs the user names its card, opens it and has no button of its own", () => {
  const card = { number: 5, title: "Export the list" };
  const failed = show({ ...base, kind: "checkFailed", card });
  assert.deepEqual([failed.state, failed.text, failed.tone, failed.place, failed.placeText, failed.actions], ["The Check of ONE-5 failed", "Export the list", "error", { kind: "card", project: 1, number: 5, isToAnswer: true }, "Open ONE-5", []]);
  assert.equal(show({ ...base, kind: "checkNeedsUser", card }).state, "The Check of ONE-5 needs you");
  assert.notEqual(failed.key, show({ ...base, kind: "checkFailed", card: { ...card, number: 6 } }).key);
});

test("a question that the page can answer has its text and its answer in the line", () => {
  const asking = bot(1, "maple", { questions: { place: "here", open: { request: "q", askedAtMilliseconds: 0, parts: 1, answer: { kind: "here" } }, last: null } });
  const line: InboxLineView = { ...base, kind: "question", address: "t1", isKnown: true };
  const shown = show(line, { ...knownWith({ bots: [asking] }), askedBy: () => "Which list?" });
  assert.deepEqual([shown.state, shown.text, shown.placeText, shown.question, shown.place], ["Asks you", "Which list?", "Answer", 1, { kind: "conversation", bot: 1, target: null, isToAnswer: true }]);
  assert.equal(show({ ...line, isKnown: false }, knownWith({ bots: [asking] })).question, undefined);
  assert.equal(show(line).placeText, "Open terminal");
});

test("a message of a card that was interrupted or failed has the key and the title of the card, never the text for the bot", () => {
  const ofCard = { run: 1, project: 1, number: 5, title: "Paint the button", isRemoved: false, part: "card", startedBy: { kind: "user" } } as const;
  const one = { ...ended(3), text: "<card>", ofCard };
  const lines = [show({ ...base, kind: "stopped", inDoubt: [], interrupted: [one], box: null, waiting: 0 }), show({ ...base, kind: "failed", failures: [one], lastFailureAtMilliseconds: null })];
  for (const { items } of lines) {
    assert.deepEqual([items[0]?.text, items[0]?.actions.map(({ label, question }) => [label, question?.text])], ["ONE-5: Paint the button", [["Send again: ONE-5: Paint the button", "ONE-5: Paint the button"], ["Done with: ONE-5: Paint the button", undefined]]]);
  }
});
