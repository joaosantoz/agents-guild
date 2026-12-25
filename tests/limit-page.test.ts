import assert from "node:assert/strict";
import test from "node:test";
import type { InboxLineView } from "../contract/inbox.ts";
import type { LimitOfAgent, LimitOfDelivery, OpenDelivery, QueueView } from "../contract/queue.ts";
import type { BotView } from "../contract/team.ts";
import type { AgentRow } from "../web/agents/rows.ts";
import { standOf } from "../web/conversation/stand.ts";
import { accountNotice, cancelledWait, limitedMessage, limitOfBot } from "../web/limits/text.ts";
import { type Around, botRow } from "../web/list/bot-row.ts";
import { atText, momentText } from "../web/list/time.ts";
import { noLook, noModel, nothingSaid } from "./models.ts";

const at = (hour: number, minutes = 0, day = 6) => new Date(2026, 4, day, hour, minutes).getTime();
const now = at(13, 30);
const plain = (text: string | null | undefined) => text?.replace(/\s/g, " ");
const limit = (changes: Partial<LimitOfDelivery> = {}): LimitOfDelivery => ({ of: "account", model: null, moment: "waits", untilMilliseconds: at(15), sinceMilliseconds: at(12), triedAtMilliseconds: null, ...changes });
const delivery = (changes: Partial<OpenDelivery> = {}): OpenDelivery => ({ id: 7, message: 3, author: { kind: "user" }, roomName: null, text: "Go", createdAtMilliseconds: at(12), state: "arrived", waitsBecause: null, reason: null, tries: 1, nextTryAtMilliseconds: at(14, 45), waysOut: ["tryNow", "giveUp"], limit: limit(), ...changes });
const queue = (one: OpenDelivery, pause: QueueView["pause"] = null): QueueView => ({ pause, bots: [{ bot: 1, waiting: 0, deliveries: [delivery({ id: 6, limit: undefined as never }), one], box: null, stoppedByFailures: null }] });
const bot: BotView = { id: 1, project: 1, name: "maple", agent: "claude", folder: "/t", description: "", look: noLook, state: { kind: "ready" }, address: "t1", background: { kind: "notKnown" }, model: noModel, ...nothingSaid, turn: { kind: "none" }, oldTerminal: null };
const failedAgent: AgentRow = { key: "t1 1", address: "t1", createdAtMilliseconds: 1, title: "maple", details: [], situation: "error", text: "error", message: "limit", elapsed: "12 min", isReachable: true, isRemote: false, isTask: false };

function shown(changes: Partial<LimitOfDelivery>, own: Partial<BotView> = {}, around: Partial<Around> = {}) {
  const row = botRow({ ...bot, ...own }, { agent: failedAgent, lines: [], areAgentsLive: true, now, limit: limitOfBot(queue(delivery({ limit: limit(changes) })), 1), ...around });
  return [plain(row.text), plain(standOf({ ...bot, ...own }, row, failedAgent, now).text), row.mark];
}

test("the row and the line above the field say each moment of a limit, without a mark", () => {
  assert.deepEqual(shown({}), ["Waits until 15:00", "Waits for the limit until 15:00", null]);
  assert.deepEqual(shown({ untilMilliseconds: at(15, 0, 8) }), ["Waits until May 8, 15:00", "Waits for the limit until May 8, 15:00", null]);
  assert.deepEqual(shown({ of: "model", model: "opus" }), ["Waits until 15:00", "Waits for the limit of opus until 15:00", null]);
  assert.deepEqual(shown({ of: "model" }), ["Waits until 15:00", "Waits for the limit of its model until 15:00", null]);
  assert.deepEqual(shown({ moment: "soon" }), ["Goes on soon", "The limit ended. maple goes on soon.", null]);
  assert.deepEqual(shown({ moment: "trying" }, { turn: { kind: "running", doing: null } }), ["Trying again", "Trying again", null]);
  assert.deepEqual(shown({ untilMilliseconds: null }), ["Waits for the limit", "Waits for the limit. The app tries again at 14:45.", null]);
});

test("what needs the user, a new answer, a bot that is off and a pause win over the wait", () => {
  const line: InboxLineView = { kind: "question", bot: 1, sinceMilliseconds: now, address: "t1", isKnown: true, limit: { untilMilliseconds: at(15), hasEnded: false } };
  const lines = [{ line, shown: { key: "", bot: "maple", state: "Needs you", tone: "needsYou", details: "", text: null, notes: [], items: [], actions: [], place: null, placeText: "" } }] as const;
  assert.deepEqual(shown({}, {}, { lines }), ["Asks about the limit", "maple needs you", "asks"]);
  assert.equal(shown({}, { unseenAnswer: { atMilliseconds: now, entry: "1" } })[2], "new");
  assert.equal(shown({}, { state: { kind: "off", reason: null } })[0], "Off");
  assert.equal(limitOfBot(queue(delivery(), { sinceMilliseconds: now, because: "user", willGoOut: 1 }), 1), null);
});

test("a message says why it waits and what the app already tried", () => {
  const said = (changes: Partial<LimitOfDelivery>, own: Partial<OpenDelivery> = {}) => {
    const message = limitedMessage(delivery({ limit: limit(changes), ...own }), "maple", now);
    return [message?.state, plain(message?.note) ?? null];
  };
  assert.deepEqual(said({}), ["Waits for the limit", "maple stopped in the middle and goes on at 15:00."]);
  assert.deepEqual(said({}, { state: "waiting" }), ["Waits for the limit", "It goes out at 15:00."]);
  assert.deepEqual(said({ untilMilliseconds: null }), ["Waits for the limit", "maple stopped in the middle. The app tries again at 14:45."]);
  assert.deepEqual(said({ untilMilliseconds: null }, { state: "waiting" }), ["Waits for the limit", "The app tries again at 14:45."]);
  assert.deepEqual(said({ triedAtMilliseconds: at(13, 20), untilMilliseconds: at(17) }), ["Waits for the limit", "Tried at 13:20. The limit now ends at 17:00."]);
  assert.deepEqual(said({ triedAtMilliseconds: at(13, 20), untilMilliseconds: null }), ["Waits for the limit", "Tried at 13:20. The app tries again at 14:45."]);
  assert.deepEqual([said({ moment: "soon" }), said({ moment: "trying" })], [["Goes on soon", null], ["Trying again…", null]]);
  assert.equal(limitedMessage(delivery({ limit: undefined as never }), "maple", now), null);
  assert.equal(plain(cancelledWait(at(13, 20), "maple", now).note), "You cancelled the wait at 13:20. What maple did before stays.");
});

test("the account has one notice, and only the server says that its limit ended", () => {
  const said = (changes: Partial<LimitOfAgent>) => plain(accountNotice({ agent: "claude", sinceMilliseconds: at(12), untilMilliseconds: at(15), nextTryAtMilliseconds: null, hasEnded: false, bots: [1, 2, 3, 4], ...changes }, now));
  assert.equal(said({}), "Claude Code reached its limit. 4 bots go on at 15:00.");
  assert.equal(said({ bots: [1], untilMilliseconds: at(13) }), "Claude Code reached its limit. 1 bot goes on at 13:00.");
  assert.equal(said({ untilMilliseconds: at(15, 0, 8) }), "Claude Code reached its limit. 4 bots go on at 15:00 on May 8.");
  assert.equal(said({ bots: [1], hasEnded: true }), "The limit of Claude Code ended. 1 bot goes on soon.");
  assert.equal(said({ bots: [] }), "Claude Code reached its limit until 15:00.");
  assert.equal(said({ hasEnded: true, bots: [1, 2, 3] }), "The limit of Claude Code ended. 3 bots go on soon.");
  assert.equal(said({ untilMilliseconds: null, nextTryAtMilliseconds: at(14, 45) }), "Claude Code reached its limit and didn't say until when. The app tries again at 14:45.");
});

test("the day comes before the hour, or after it when the text has at, and neither breaks in the middle", () => {
  const other = at(15, 0, 8);
  assert.deepEqual([momentText(at(9, 5), now), atText(at(9, 5), now)], ["09:05", "at\u00a009:05"]);
  assert.deepEqual([momentText(other, now), atText(other, now)].map(plain), ["May 8, 15:00", "at 15:00 on May 8"]);
  assert.doesNotMatch(momentText(other, now) + atText(other, now), / /);
});
