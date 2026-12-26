import assert from "node:assert/strict";
import test from "node:test";
import type { InboxLineView } from "../contract/inbox.ts";
import type { LimitOfAgent, LimitOfDelivery, OpenDelivery, QueueView } from "../contract/queue.ts";
import type { BotView, TeamView } from "../contract/team.ts";
import type { AgentRow } from "../web/agents/rows.ts";
import { standOf } from "../web/conversation/stand.ts";
import { accountNotice, cancelledWait, cancelQuestion, cardEndText, continueProblem, goingOn, holdOf, limitCalls, limitCallText, limitedCard, limitedCards, limitedMessage, limitOfBot } from "../web/limits/text.ts";
import { type Around, botRow } from "../web/list/bot-row.ts";
import { partedBy } from "../web/conversation/waiting.ts";
import { atText, momentText } from "../web/list/time.ts";
import { noLook, noModel, nothingSaid } from "./models.ts";

const at = (hour: number, minutes = 0, day = 6) => new Date(2026, 4, day, hour, minutes).getTime();
const now = at(13, 30);
const plain = (text: string | null | undefined) => text?.replace(/\s/g, " ");
const limit = (changes: Partial<LimitOfDelivery> = {}): LimitOfDelivery => ({ of: "account", model: null, moment: "waits", untilMilliseconds: at(15), sinceMilliseconds: at(12), triedAtMilliseconds: null, ...changes });
const delivery = (changes: Partial<OpenDelivery> = {}): OpenDelivery => ({ id: 7, message: 3, author: { kind: "user" }, roomName: null, text: "Go", createdAtMilliseconds: at(12), state: "arrived", waitsBecause: null, reason: null, tries: 1, nextTryAtMilliseconds: at(14, 45), waysOut: ["tryNow", "giveUp"], limit: limit(), ...changes });
const queue = (one: OpenDelivery, pause: QueueView["pause"] = null): QueueView => ({ pause, bots: [{ bot: 1, waiting: 0, deliveries: [delivery({ id: 6, limit: undefined as never }), one], box: null, stoppedByFailures: null }] });
const bot: BotView = { id: 1, project: 1, name: "maple", agent: "claude", folder: "/t", description: "", descriptionVersion: 1, descriptionChange: null, lookChange: null, lead: { version: 1, bot: null, removed: null }, leadChange: null, look: noLook, state: { kind: "ready" }, address: "t1", background: { kind: "notKnown" }, model: noModel, ...nothingSaid, turn: { kind: "none" }, oldTerminal: null };
const failedAgent: AgentRow = { key: "t1 1", address: "t1", createdAtMilliseconds: 1, title: "maple", details: [], situation: "error", text: "error", message: "limit", elapsed: "12 min", isReachable: true, isRemote: false, isTask: false };

function shown(changes: Partial<LimitOfDelivery>, own: Partial<BotView> = {}, around: Partial<Around> = {}) {
  const row = botRow({ ...bot, ...own }, { agent: failedAgent, lines: [], areAgentsLive: true, now, limit: limitOfBot(queue(delivery({ limit: limit(changes) })), 1), ...around });
  return [plain(row.text), plain(standOf({ ...bot, ...own }, row, failedAgent, now).text), row.mark];
}

test("a bot whose own turn a limit stopped says until when, also while the app expects to close its question", () => {
  const view: QueueView = { pause: null, bots: [{ bot: 1, waiting: 0, deliveries: [], box: null, stoppedByFailures: null, laterLimit: limit() }] };
  const asking = { ...bot, state: { kind: "asking" } as const };
  const around = { agent: { ...failedAgent, situation: "needsYou" as const, message: "dialog open" }, lines: [], areAgentsLive: true, now };
  const row = botRow(asking, { ...around, limit: limitOfBot(view, 1) });
  assert.deepEqual([plain(row.text), row.mark], ["Waits until 15:00", null]);
  assert.equal(botRow(asking, { ...around, limit: null }).mark, "asks");
  assert.equal(botRow({ ...asking, questions: { ...asking.questions, open: { id: "q" } as never } }, { ...around, limit: limitOfBot(view, 1) }).mark, "asks");
  assert.equal(limitOfBot({ ...view, pause }, 1), null);
});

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
    const message = limitedMessage(delivery({ limit: limit(changes), ...own }), "maple", now, null);
    return [message?.state, plain(message?.note) ?? null];
  };
  assert.deepEqual(said({}), ["Waits for the limit", "maple stopped in the middle and goes on at 15:00."]);
  assert.deepEqual(said({}, { state: "waiting" }), ["Waits for the limit", "It goes out at 15:00."]);
  assert.deepEqual(said({ untilMilliseconds: null }), ["Waits for the limit", "maple stopped in the middle. The app tries again at 14:45."]);
  assert.deepEqual(said({ untilMilliseconds: null }, { state: "waiting" }), ["Waits for the limit", "The app tries again at 14:45."]);
  assert.deepEqual(said({ triedAtMilliseconds: at(13, 20), untilMilliseconds: at(17) }), ["Waits for the limit", "Tried at 13:20. The limit now ends at 17:00."]);
  assert.deepEqual(said({ triedAtMilliseconds: at(13, 20), untilMilliseconds: null }), ["Waits for the limit", "Tried at 13:20. The app tries again at 14:45."]);
  assert.deepEqual([said({ moment: "soon" }), said({ moment: "trying" })], [["Goes on soon", null], ["Trying again…", null]]);
  assert.equal(limitedMessage(delivery({ limit: undefined as never }), "maple", now, null), null);
  assert.equal(plain(cancelledWait(at(13, 20), "maple", now).note), "You cancelled the wait at 13:20. What maple did before stays.");
});

test("the account has one notice, and only the server says that its limit ended", () => {
  const said = ({ bots = [1, 2, 3, 4], ...changes }: Partial<LimitOfAgent>) => plain(accountNotice({ agent: "claude", sinceMilliseconds: at(12), untilMilliseconds: at(15), nextTryAtMilliseconds: null, hasEnded: false, bots, ...changes }, bots.length, now));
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

const asked = (own: Partial<OpenDelivery>, way: "cancel" | "giveUp" = "giveUp") => cancelQuestion(way, delivery(own), "maple", "ORC");
const refused = (code: string) => continueProblem({ code, message: "No.", address: null });
const onCard = (own: Partial<OpenDelivery>) => limitedCard(delivery(own), "barnaby", now, null);
const saidInRoom = (changes: Partial<LimitOfDelivery>) => plain(limitCallText({ ...limit(changes), nextTryAtMilliseconds: at(14, 45) }, "maple", now, null));
const pause = { sinceMilliseconds: now, because: "user", willGoOut: 1 } as const;
type Held = { readonly isPaused?: boolean; readonly isOff?: boolean };
const teamWith = (one: OpenDelivery, { isPaused = false, isOff = false }: Held = {}): TeamView => ({ kind: "ready", id: "team", projects: [], agents: [], categories: [], categoryChanges: [], leftOver: [], failedCopy: null, isGuildClosed: false, restores: [], bots: [isOff ? { ...bot, state: { kind: "off", reason: null } } : bot], queue: queue(one, isPaused ? pause : null) });
const board = (one: OpenDelivery, held: Held = {}, project = 1) => [...limitedCards(teamWith(one, held), project)];
const none = (changes: Partial<LimitOfAgent>) => plain(accountNotice({ agent: "claude", sinceMilliseconds: at(12), untilMilliseconds: at(15), nextTryAtMilliseconds: at(14, 45), hasEnded: false, bots: [1], ...changes }, 0, now));
const waiting = (one: OpenDelivery) => partedBy([], { bot: 1, waiting: 0, deliveries: [one], box: null, stoppedByFailures: null }).waiting.map(({ hasArrived }) => hasArrived);

test("cancelling says what stays, and how the card ends", () => {
  assert.deepEqual(asked({}), { warning: "maple doesn't go on with it by itself. What it did before stays.", back: "Keep waiting" });
  assert.equal(asked({ state: "waiting", waysOut: ["cancel"] }, "cancel")?.warning, "The bot won't receive it.");
  assert.match(asked({ card: 4, waysOut: ["giveUp"] })?.warning ?? "", /stays\. ORC-4 ends as interrupted, and you can try again there\.$/);
  assert.match(asked({ card: 4, state: "waiting", waysOut: ["cancel"] }, "cancel")?.warning ?? "", /receive it\. ORC-4 ends as cancelled, and you can try again there\.$/);
  assert.equal(asked({ limit: undefined as never }), null);
  assert.equal(asked({ state: "unconfirmed", waysOut: ["cancel"] }, "cancel"), null);
});

test("without a limit, a message in doubt cancels its card and one that is given up fails it", () => {
  const noLimit = { card: 4, limit: undefined as never };
  assert.match(cardEndText("cancel", delivery({ ...noLimit, state: "unconfirmed", waysOut: ["cancel", "sendAgain"] }), "ORC"), /^ ORC-4 ends as cancelled,/);
  assert.match(cardEndText("giveUp", delivery({ ...noLimit, waysOut: ["tryNow", "giveUp"] }), "ORC"), /^ ORC-4 ends as failed,/);
  assert.equal(cardEndText("giveUp", delivery({ ...noLimit, waysOut: [] }), "ORC"), "");
  assert.equal(cardEndText("cancel", delivery({ limit: undefined as never, waysOut: ["cancel"] }), "ORC"), "");
});

test("a click that comes too late says nothing, and a lost answer says that it is safe to try again", () => {
  assert.deepEqual([continueProblem(null), refused("not_trying"), refused("no_answer"), refused("other")], [null, null, "The server didn't answer. It is safe to try again.", "No."]);
});

test("the card says when its bot goes on, and the board knows the cards that wait", () => {
  assert.deepEqual([onCard({})?.state, plain(onCard({})?.note)], ["Waits for the limit", "barnaby goes on at 15:00."]);
  assert.equal(plain(onCard({ limit: limit({ triedAtMilliseconds: at(13, 20) }) })?.note), "Tried at 13:20. The limit now ends at 15:00.");
  assert.equal(onCard({ limit: limit({ moment: "soon" }) })?.state, "Goes on soon");
  const over = delivery({ card: 4, limit: limit({ moment: "soon" }) });
  assert.deepEqual([board(delivery({ card: 4 })), board(delivery({ card: 4 }), {}, 2), board(delivery())], [[[4, "Waits for the limit"]], [], []]);
  assert.deepEqual([board(over), board(over, { isPaused: true }), board(over, { isOff: true })], [[[4, "Goes on soon"]], [[4, "The limit ended"]], [[4, "The limit ended"]]]);
});

test("the call of a room says that its bot waits", () => {
  assert.equal(saidInRoom({}), "maple waits for the limit until 15:00.");
  assert.equal(saidInRoom({ untilMilliseconds: null }), "maple waits for the limit. The app tries again at 14:45.");
  assert.deepEqual([saidInRoom({ moment: "soon" }), saidInRoom({ moment: "trying" })], ["The limit ended. maple goes on soon.", "maple is trying again."]);
});

test("a message stays at the end while the app tries it, and leaves when the bot goes on", () => {
  assert.deepEqual(waiting(delivery({ waysOut: [], limit: limit({ moment: "trying" }) })), [false]);
  assert.deepEqual(waiting(delivery({ waysOut: [], limit: undefined as never })), [true]);
});

test("while the team is paused or the bot is off, no text says that the bot goes on by itself", () => {
  const paused = { isPaused: true, isOff: false };
  const off = { isPaused: false, isOff: true };
  const said = (hold: typeof paused, changes: Partial<LimitOfDelivery> = {}, own: Partial<OpenDelivery> = {}) => {
    const { state, note } = limitedMessage(delivery({ limit: limit(changes), ...own }), "maple", now, hold) ?? assert.fail();
    return [state, plain(note)];
  };
  assert.deepEqual(said(paused), ["Waits for the limit", "The limit ends at 15:00. maple goes on only after you resume the messages."]);
  assert.deepEqual(said(off, { untilMilliseconds: null }), ["Waits for the limit", "maple goes on only after you turn it on."]);
  assert.deepEqual(said({ isPaused: true, isOff: true }, { moment: "soon" }), ["The limit ended", "maple goes on only after you turn it on and resume the messages."]);
  assert.equal(said(paused, { triedAtMilliseconds: at(13, 20) })[1], "Tried at 13:20. The limit ends at 15:00. maple goes on only after you resume the messages.");
  assert.equal(said(paused, { untilMilliseconds: null }, { state: "waiting" })[1], "It goes out only after you resume the messages.");
  assert.equal(said(off, {}, { state: "waiting" })[1], "The limit ends at 15:00. It goes out only after you turn maple on.");
  assert.equal(plain(limitedCard(delivery({ state: "waiting" }), "maple", now, off)?.note), "The limit ends at 15:00. maple goes on only after you turn it on.");
  assert.deepEqual([holdOf(false, bot), holdOf(true, bot)], [null, paused]);
});

test("the call of a room and the count of the notice also know who is held", () => {
  const call = (held: Held, changes: Partial<LimitOfDelivery> = {}) => plain(limitCalls(teamWith(delivery({ limit: limit(changes) }), held), now).get(7));
  assert.equal(call({}), "maple waits for the limit until 15:00.");
  assert.equal(call({ isPaused: true }), "maple waits for the limit until 15:00, and goes on only after you resume the messages.");
  assert.equal(call({ isOff: true }, { untilMilliseconds: null }), "maple waits for the limit, and goes on only after you turn it on.");
  assert.equal(call({ isPaused: true }, { moment: "soon" }), "The limit ended. maple goes on only after you resume the messages.");
  assert.deepEqual([goingOn(teamWith(delivery()), [1, 2]), goingOn(teamWith(delivery(), { isOff: true }), [1, 2]), goingOn(teamWith(delivery(), { isPaused: true }), [1, 2])], [2, 1, 0]);
  assert.deepEqual([none({}), none({ untilMilliseconds: null }), none({ hasEnded: true })], ["Claude Code reached its limit until 15:00.", "Claude Code reached its limit and didn't say until when.", "The limit of Claude Code ended."]);
});
