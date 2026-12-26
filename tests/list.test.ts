import assert from "node:assert/strict";
import test from "node:test";
import type { InboxLineView } from "../contract/inbox.ts";
import type { RoomLastLine } from "../contract/rooms.ts";
import type { BotDoing, BotState, BotView, LastMessage } from "../contract/team.ts";
import type { AgentRow } from "../web/agents/rows.ts";
import type { Situation } from "../web/agents/situation.ts";
import { standOf } from "../web/conversation/stand.ts";
import { shownLines } from "../web/inbox/lines.ts";
import { type Around, type BotRow, botRow, shortElapsed, spokenState } from "../web/list/bot-row.ts";
import { colorOfNumber } from "../web/bots/colors.ts";
import { nextKey } from "../web/list/keys.ts";
import { closesByItself, groupsOf, isStoredClosed, saveClosed, saveFolded, storedFolded } from "../web/list/order.ts";
import { formChoices } from "../web/list/places.ts";
import { roomRow } from "../web/list/room-row.ts";
import { steady } from "../web/list/steady.ts";
import { dayText, hourText, whenText } from "../web/list/time.ts";
import { memory } from "./memory-storage.ts";
import { noLook, noModel, nothingSaid } from "./models.ts";

const now = new Date(2026, 4, 6, 14, 32).getTime();
const minute = 60_000;
const bot = (changes: Partial<BotView> = {}): BotView => ({ id: 1, project: 1, name: "maple", agent: "claude", folder: "/t", description: "", descriptionVersion: 1, descriptionChange: null, lookChange: null, lead: { version: 1, bot: null, removed: null }, leadChange: null, look: noLook, state: { kind: "ready" }, address: "t1", background: { kind: "notKnown" }, model: noModel, ...nothingSaid, turn: { kind: "none" }, oldTerminal: null, ...changes });
const agent = (situation: Situation, changes: Partial<AgentRow> = {}): AgentRow => ({ key: "t1 1", address: "t1", createdAtMilliseconds: 1, title: "maple", details: [], situation, text: situation, message: null, elapsed: "12 min", isReachable: true, isRemote: false, isTask: false, ...changes });
const said = (author: LastMessage["author"] = { kind: "self" }, atMilliseconds = now - 20 * minute): LastMessage => ({ author, atMilliseconds, text: "The page is ready." });
const work = { kind: "known", total: 1, works: [{ kind: "command", name: "npm test", startedAtMilliseconds: now - 3 * minute }], keys: [] } as const;
const running = (doing: BotDoing | null) => ({ kind: "running", doing }) as const;

const lines = (...views: readonly InboxLineView[]) => linesOf(bot(), ...views);

function linesOf(own: BotView, ...views: readonly InboxLineView[]): Around["lines"] {
  const team = { kind: "ready", id: "team", projects: [{ id: 1, name: "one", cardPrefix: "ONE" }], categories: [], categoryChanges: [], agents: [], bots: [own], failedCopy: null, isGuildClosed: false, leftOver: [], queue: { pause: null, bots: [] }, restores: [] } as const;
  const shown = shownLines({ lines: views, areQuestionsKnown: true, botsWithNameOfUser: [] }, { team, rooms: [], now });
  return views.flatMap((line, index) => (shown[index] ? [{ line, shown: shown[index] }] : []));
}

const row = (changes: Partial<BotView> = {}, around: Partial<Around> = {}): BotRow => botRow(bot(changes), { agent: agent("stopped"), lines: [], areAgentsLive: true, now, ...around });
const parts = ({ text, mark, elapsed, when }: BotRow) => [text, mark, elapsed, when];
const asks: InboxLineView = { kind: "asks", bot: 1, sinceMilliseconds: now - 4 * minute, call: 1, calls: 1, paragraph: "@zoe red or white?", place: { kind: "chat", delivery: 1 } };
const open: InboxLineView = { kind: "question", bot: 1, sinceMilliseconds: now - 4 * minute, address: "t1", isKnown: true };

test("a turn shows its step in words, for the time of the whole turn", () => {
  const texts = (["thinking", "command", "reading", "editing", "searching", "web", "message", "tool", null] as const).map((doing) => row({ turn: running(doing) }, { agent: agent("working") }).text);
  assert.deepEqual(texts, ["Thinking", "Running a command", "Reading", "Editing a file", "Searching", "Using the web", "Talking to a bot", "Using a tool", "Working"]);
  assert.deepEqual(parts(row({ turn: running("command") }, { agent: agent("working") })), ["Running a command", null, "12 min", null]);
  assert.equal(row({ turn: running("command") }, { agent: agent("stopped") }).elapsed, null);
});

const plain = (text: string | null) => text?.replaceAll("\u00a0", " ");

test("a bot at rest says when its next reminder comes, and any other state wins", () => {
  const reminders = [now + 12 * minute, now + 18 * 60 * minute].map((dueAtMilliseconds, index) => ({ id: index + 1, text: "Look", setAtMilliseconds: now, dueAtMilliseconds }));
  assert.equal(plain(row({ reminders, lastMessage: said() }).text), "Back at 14:44 · The page is ready.");
  assert.equal(plain(row({ reminders: reminders.slice(1) }).text), "Back May 7, 08:32");
  const others = [row({ reminders, turn: running(null) }), row({ reminders, unseenAnswer: { entry: "a", atMilliseconds: now } }), row({ reminders, background: work }), row({ reminders, state: { kind: "off", reason: null } }), row({ reminders }, { areAgentsLive: false }), row({ reminders }, { lines: lines(asks) })];
  assert.ok(others.every(({ text }) => !text.includes("Back")));
  const back = (own: Partial<BotView>, around?: Partial<Around>) => plain(standOf(bot(own), row(own, around), agent("stopped"), now).back);
  // In a pause it doesn't come back at that hour.
  assert.equal(row({ reminders, lastMessage: said() }, { isPaused: true }).text, "The page is ready.");
  assert.deepEqual([{ reminders }, { reminders, unseenAnswer: { entry: "a", atMilliseconds: now } }].map((own) => back(own, { isPaused: true })), [undefined, undefined]);
  assert.equal(back({ reminders }), "back at 14:44");
  assert.equal(back({ reminders, unseenAnswer: { entry: "a", atMilliseconds: now } }), "back at 14:44");
  assert.deepEqual([{ reminders, turn: running(null) }, { reminders, background: work }, { reminders, state: { kind: "off", reason: null } as const }, {}].map((own) => standOf(bot(own), row(own), agent("stopped"), now).back), [null, null, null, null]);
});

test("a question wins over everything, with its text and since when it waits", () => {
  const turn = { turn: running("command"), unseenAnswer: { entry: "a", atMilliseconds: now } };
  assert.deepEqual(parts(row(turn, { lines: lines(asks) })), ["@zoe red or white?", "asks", "4 min", null]);
  assert.deepEqual(parts(row({ state: { kind: "asking" } }, { lines: lines(open), agent: agent("needsYou", { message: "May I run npm test?" }) })), ["May I run npm test?", "asks", "4 min", null]);
  assert.deepEqual(parts(row({ state: { kind: "asking" } }, { lines: lines(open) })), ["Answer in its terminal.", "asks", "4 min", null]);
  assert.deepEqual(parts(row({ state: { kind: "asking", question: "folderTrust" } }, { lines: lines(open) })), ["It asks if you trust its folder. Answer in its terminal.", "asks", "4 min", null]);
  assert.deepEqual(parts(row({}, { agent: agent("needsYou") })), ["Answer in its terminal.", "asks", "12 min", null]);
  assert.equal(row({}, { lines: lines(asks) }).isStrong, true);
});

test("a problem shows its reason, also while the bot is off", () => {
  const failed = { reason: "why", text: "text", delivery: 1, room: null, message: null };
  assert.deepEqual(parts(row({ state: { kind: "stuck", problem: { kind: "folderMissing" } } })), ["Its folder isn't there anymore, can't be reached, or became a link.", "problem", null, null]);
  assert.deepEqual(parts(row({ state: { kind: "notStarted" } })), ["Open its terminal to see why.", "problem", null, null]);
  assert.deepEqual(parts(row({}, { lines: lines({ kind: "failed", bot: 1, sinceMilliseconds: now - minute, failures: [failed], lastFailureAtMilliseconds: null }) })), ["A message failed", "problem", "1 min", null]);
  assert.deepEqual(parts(row({}, { lines: lines({ kind: "stopped", bot: 1, sinceMilliseconds: now - minute, inDoubt: [], interrupted: [failed], box: null, waiting: 0 }) })), ["Interrupted: why", "problem", "1 min", null]);
  assert.deepEqual(parts(row({}, { agent: agent("error", { message: "No credit" }) })), ["No credit", "problem", "12 min", null]);
  assert.deepEqual(parts(row({}, { agent: agent("didNotStart") })), ["Open its terminal to see why.", "problem", "12 min", null]);
  const closed = { state: { kind: "off", reason: "terminal closed" } } as const;
  const off = row(closed, { lines: linesOf(bot(closed), { kind: "off", bot: 1, sinceMilliseconds: now - minute, reason: "terminal closed" }) });
  assert.deepEqual([off.text, off.mark, off.face], ["Its terminal was closed.", "problem", "problem"]);
});

test("an answer not seen wins over the work in the background, and a turn wins over both and keeps the check", () => {
  const unseen = { background: work, lastMessage: said(), unseenAnswer: { entry: "a", atMilliseconds: now - 20 * minute } };
  assert.deepEqual(parts(row(unseen)), ["The page is ready.", "new", null, "14:12"]);
  assert.deepEqual(parts(row({ ...unseen, turn: running(null) }, { agent: agent("working") })), ["Working", "new", "12 min", null]);
  assert.deepEqual(parts(row({ background: work, lastMessage: said() })), ["In the background", null, "3 min", null]);
});

test("a stopped bot shows its last message with who wrote it, or only that it stopped", () => {
  const written = (author: LastMessage["author"]) => row({ lastMessage: said(author) }).text;
  assert.deepEqual([written({ kind: "self" }), written({ kind: "user" }), written({ kind: "bot", bot: 2, name: "pebble" })], ["The page is ready.", "You: The page is ready.", "pebble: The page is ready."]);
  assert.deepEqual(parts(row()), ["Stopped", null, null, null]);
  assert.equal(row({ lastMessage: said({ kind: "user" }, now - 24 * 60 * minute) }).when, "Yesterday");
});

test("a bot that changes, that is off or whose turn isn't known says it, and never that it stopped", () => {
  const text = (state: BotState) => row({ state, lastMessage: said() }).text;
  assert.deepEqual([text({ kind: "turningOff" }), text({ kind: "waiting" }), text({ kind: "removing" }), text({ kind: "starting" })], ["Turning off", "Turning on", "Being removed", "Starting"]);
  assert.deepEqual([row({ state: { kind: "off", reason: null } }).text, row({ state: { kind: "off", reason: null } }).face], ["Off", "off"]);
  assert.deepEqual([row({ turn: { kind: "notKnown" }, lastMessage: said() }).text, row({ turn: { kind: "notKnown" } }).state], ["Not known", "Not known"]);
});

test("without the server nothing says what a bot does now, and its last message stays", () => {
  const lost = { areAgentsLive: false, agent: agent("working"), lines: lines(asks) };
  assert.deepEqual(parts(row({ turn: running("command"), lastMessage: said() }, lost)), ["The page is ready.", null, null, "14:12"]);
  assert.deepEqual([row({ turn: running("command") }, lost).state, row({ state: { kind: "off", reason: null } }, lost).text], ["Not known", "Off"]);
});

test("a screen reader hears the state and the whole time, and the row shows a short one", () => {
  assert.equal(spokenState(row({}, { lines: lines(asks) })), "needs you");
  assert.deepEqual([shortElapsed("under 1 min"), shortElapsed("4 min")], ["< 1 min", "4 min"]);
});

test("the line above the field has the state in words, with the time apart", () => {
  const stand = (changes: Partial<BotView> = {}, around: Partial<Around> = {}) => {
    const own = around.agent === undefined ? agent("stopped") : around.agent;
    const { text, time, isWork, canTurnOn } = standOf(bot(changes), row(changes, around), own, now);
    return [text, time, isWork, canTurnOn];
  };
  assert.deepEqual(stand({ turn: running("command") }, { agent: agent("working") }), ["Running a command", "12 min", false, false]);
  const isProblem = (around: Partial<Around>) => standOf(bot(), row({}, around), agent("stopped"), now).isProblem;
  assert.deepEqual([isProblem({}), isProblem({ lines: lines(asks) }), isProblem({ agent: agent("error") })], [false, false, true]);
  assert.deepEqual(stand({}, { lines: lines(asks) }), ["maple needs you", "4 min", false, false]);
  assert.deepEqual(stand({ lastMessage: said() }), ["Stopped", "12 min ago", false, false]);
  assert.deepEqual(stand({ unseenAnswer: { entry: "a", atMilliseconds: now } }), ["Stopped", "12 min ago", false, false]);
  assert.deepEqual(stand({ background: work }), ["In the background · npm test", "3 min", true, false]);
  assert.deepEqual(stand({ state: { kind: "off", reason: null } }, { agent: null }), ["maple is off.", null, false, true]);
  const changing = { id: 1, to: { model: "moss-1", effort: "low" }, from: null, by: null, kind: "changing" } as const;
  assert.equal(stand({ state: { kind: "off", reason: null }, model: { ...noModel, change: changing } }, { agent: null })[3], false);
});

const steps = (text: string) => new Map([[1, text]]);

test("the step of a turn changes at most once in a second, and the last one always arrives", () => {
  const first = steady(new Map(), steps("Reading"), 1000);
  const early = steady(first.shown, steps("Thinking"), 1400);
  const late = steady(early.shown, steps("Searching"), 2000);
  assert.deepEqual([first, early, late].map(({ shown, isPending }) => [shown.get(1)?.text, isPending]), [["Reading", false], ["Reading", true], ["Searching", false]]);
  assert.equal(steady(late.shown, new Map(), 2100).shown.size, 0);
  assert.equal(steady(first.shown, steps("Reading"), 1400).isPending, false, "the same step waits for nothing");
});

const at = (month: number, day: number, hour = 9, year = 2026) => new Date(year, month, day, hour, 5).getTime();

test("the days are counted by the calendar", () => {
  assert.deepEqual([at(4, 6, 0), at(4, 5, 23), at(4, 3), at(3, 29), at(3, 29, 9, 2025)].map((one) => dayText(one, now)), ["Today", "Yesterday", "Sunday", "Apr 29", "Apr 29, 2025"]);
  assert.deepEqual([hourText(at(4, 6, 0)), whenText(at(4, 6), now), whenText(at(4, 5), now)], ["00:05", "09:05", "Yesterday"]);
});

test("a day of 23 hours is still one day", (context) => {
  const zone = process.env["TZ"];
  context.after(() => {
    if (zone === undefined) delete process.env["TZ"];
    else process.env["TZ"] = zone;
  });
  process.env["TZ"] = "America/New_York";
  assert.equal(dayText(new Date(2026, 2, 8, 0, 30).getTime(), new Date(2026, 2, 9, 0, 30).getTime()), "Yesterday");
});

test("the keys go from row to row and stop at the ends", () => {
  const keys = ["inbox", "bot 1", "others"];
  assert.deepEqual(["ArrowDown", "ArrowUp", "Home", "End", "Enter"].map((key) => nextKey(keys, "bot 1", key)), ["others", "inbox", "inbox", "others", null]);
  assert.deepEqual([nextKey(keys, "inbox", "ArrowUp"), nextKey(keys, "others", "ArrowDown")], ["inbox", "others"]);
});

test("the list has the bots of each project, also of an empty one, and what is folded stays so", () => {
  const storage = memory();
  const groups = groupsOf([{ id: 1, name: "one" }, { id: 2, name: "two" }], [bot({ id: 3 }), bot({ id: 1 })]);
  assert.deepEqual(groups.map(({ project, bots }) => [project.name, bots.map(({ id }) => id)]), [["one", [3, 1]], ["two", []]]);
  assert.deepEqual([...storedFolded(storage)], []);
  saveFolded(new Set([2, 5]), storage);
  assert.deepEqual([...storedFolded(storage)], [2, 5]);
  assert.equal(isStoredClosed(storage), false);
  saveClosed(true, storage);
  assert.equal(isStoredClosed(storage), true);
});

const closes = (side: "profile" | "terminal" | null, ...widths: readonly number[]) => widths.map((width) => closesByItself(width, side));

test("the list closes by itself when three parts don't fit", () => {
  assert.deepEqual(closes("terminal", 1101, 1100), [false, true]);
  assert.deepEqual(closes("profile", 1041, 1040), [false, true]);
  assert.deepEqual(closes(null, 761, 760), [false, true]);
});

const kinds = (...given: readonly [boolean, boolean]) => formChoices(...given).map(({ id }) => id);

test("a bot keeps its color, and the menu offers only what can be created", () => {
  assert.deepEqual([1, 7, 8, 12, 13].map(colorOfNumber), ["red", "pink", "orange", "stone", "red"]);
  assert.deepEqual([kinds(true, true), kinds(true, false), kinds(false, false)], [["bot", "room", "category", "project", "setup", "task"], ["project", "setup", "task"], ["task"]]);
});

const nameOf = (id: number) => ["", "maple", "pebble"][id] ?? "";
const written = (author: RoomLastLine["author"], text: string) => roomRow({ members: [1, 2], lastLine: { author, atMilliseconds: now, text } }, nameOf, now);

test("a room shows its last message with who wrote it, and its members while nobody wrote", () => {
  assert.deepEqual([written({ kind: "user", name: null }, "Is it ready?"), written({ kind: "bot", bot: 1, name: "maple" }, "Yes")], [{ text: "You: Is it ready?", when: "14:32" }, { text: "maple: Yes", when: "14:32" }]);
  assert.equal(written({ kind: "bot", bot: 1, name: "maple" }, "").text, "maple sent a message");
  assert.deepEqual([[1, 2], []].map((members) => roomRow({ members, lastLine: null }, nameOf, now)), [{ text: "maple, pebble", when: "" }, { text: "No bots", when: "" }]);
});

test("the row shows what a bot wrote without the signs, and what the user wrote as it was typed", () => {
  const text = "## Done: **a** and `b`";
  const last = (author: LastMessage["author"]) => row({ lastMessage: { author, atMilliseconds: now, text } }).text;
  assert.deepEqual([{ kind: "self" } as const, { kind: "bot", bot: 2, name: "pebble" } as const, { kind: "user" } as const].map(last), ["Done: a and b", "pebble: Done: a and b", `You: ${text}`]);
  assert.deepEqual([written({ kind: "bot", bot: 1, name: "maple" }, text).text, written({ kind: "user", name: null }, text).text], ["maple: Done: a and b", `You: ${text}`]);
});

const face = (...given: Parameters<typeof row>) => row(...given).face;

test("each state has its face, and what the app doesn't know has one of its own", () => {
  assert.deepEqual([face({ turn: running("thinking") }), face({ turn: running("command") }), face({ turn: running(null) }), face({ background: work })], ["thinks", "works", "works", "works"]);
  assert.deepEqual([face({}, { agent: agent("needsYou") }), face({}, { agent: agent("error") }), face({ unseenAnswer: { entry: "a", atMilliseconds: now } }), face()], ["asks", "problem", "done", "stopped"]);
  assert.deepEqual([face({ state: { kind: "turningOff" } }), face({ state: { kind: "starting" } }), face({ state: { kind: "removing" } })], ["awake", "awake", "awake"]);
  assert.deepEqual([face({ turn: { kind: "notKnown" } }), face({ turn: running("command") }, { areAgentsLive: false }), face({ state: { kind: "off", reason: null } }, { areAgentsLive: false })], ["unknown", "unknown", "off"]);
});

test("a question that the page can answer shows its text in one line", () => {
  const asking = { state: { kind: "asking" }, questions: { place: "here", open: { request: "q", askedAtMilliseconds: 0, parts: 1, answer: { kind: "here" } }, last: null } } as const;
  const own = { lines: linesOf(bot(asking), open), asked: "Which list?\nThe old one?" };
  assert.deepEqual([row(asking, own).text, row(asking, own).hasQuestion], ["Which list? The old one?", true]);
  assert.equal(row(asking, { ...own, asked: null }).text, "Asks you something");
  assert.equal(row({ state: { kind: "asking" } }, own).hasQuestion, undefined);
});
