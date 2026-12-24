import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import test from "node:test";
import type { OpenDelivery, QueueView, WaitReason } from "../contract/queue.ts";
import { boxText, cancelText, deliveryText, emptyText, goOnText, hiddenText, pauseText, timeText, waitText } from "../web/team/queue-text.ts";
import { cancelDelivery, changePause, sayBoxIsEmpty } from "../web/team/requests.ts";
import { run } from "./running.ts";
import { fakeSession, until } from "./sessions.ts";

const now = new Date(2026, 0, 5, 14, 0).getTime();
const later = new Date(2026, 0, 5, 14, 30).getTime();
const waiting: OpenDelivery = { id: 1, message: 1, author: { kind: "user" }, roomName: null, text: "Example", createdAtMilliseconds: now, state: "waiting", waitsBecause: { kind: "paused" }, reason: null, tries: 0, nextTryAtMilliseconds: null, waysOut: ["cancel"] };
const plain = (text: string) => text.replaceAll("\u202f", " ");

const reasons: readonly (readonly [WaitReason, string])[] = [
  [{ kind: "paused" }, "The team is paused."],
  [{ kind: "botOff" }, "The bot is off."],
  [{ kind: "botStarting" }, "The bot is starting."],
  [{ kind: "inAnotherTurn" }, "The bot hasn't finished an earlier message."],
  [{ kind: "working" }, "The agent is working."],
  [{ kind: "questionOpen" }, "The agent has a question open. Answer in its terminal."],
  [{ kind: "unknownStatus" }, "The app doesn't know what the agent is doing."],
  [{ kind: "twoFailedTurns" }, "The last two turns of this bot failed, so only what you write to it goes out. When one of your messages ends well, the others go too."],
  [{ kind: "inLine" }, "Other messages go first."],
  [{ kind: "roomsWithoutAnswers" }, "Bots don't answer in rooms yet."],
  [{ kind: "boxMayHaveText", because: "stopped" }, "The message box of the bot may have text."],
  [{ kind: "terminal", because: "unreachable" }, "The machine of its terminal isn't connected."],
  [{ kind: "terminal", because: "notStartedAsAgent" }, "Its terminal didn't start as an agent."],
  [{ kind: "terminal", because: "ownedByAnotherServer" }, "Another server owns its terminal."],
  [{ kind: "terminal", because: "outlivesItsProgram" }, "Its terminal stays open after its agent ends."],
  [{ kind: "terminal", because: "programNotRunning" }, "Its agent isn't running."],
  [{ kind: "terminal", because: "unknown" }, "The app doesn't know enough about its terminal."],
  [{ kind: "terminal", because: "anotherTerminal" }, "Its terminal isn't the one that the app opened."],
  [{ kind: "tooEarly", untilMilliseconds: later }, "The app tries again at 2:30 PM."],
  [{ kind: "limitOfPair", untilMilliseconds: later }, "These two bots wrote too many messages in the last hour. It can go out at 2:30 PM."],
  [{ kind: "pairHeld", sinceMilliseconds: now }, "These two bots wrote too many messages, so the app holds what they write to each other since 2:00 PM. Write to one of them, and they go on."],
];
reasons.forEach(([reason, text]) => test(`a message that waits says why: ${reason.kind}${"because" in reason ? `, ${reason.because}` : ""}`, () => assert.equal(plain(waitText(reason, now)), text)));

test("a reason that the page doesn't know has a general sentence", () => {
  const unknown = [{ kind: "new" }, { kind: "terminal", because: "new" }] as unknown as readonly WaitReason[];
  unknown.forEach((reason) => assert.match(waitText(reason, now), /doesn't know/));
  assert.match(boxText("new" as "stopped"), /may have text/);
  assert.match(String(deliveryText({ ...waiting, waitsBecause: unknown[0] ?? null }, now).notes), /doesn't know/);
});

const shown = (changes: Partial<OpenDelivery>) => {
  const { state, notes } = deliveryText({ ...waiting, waitsBecause: null, ...changes }, now);
  return [state, notes.map(plain)];
};

test("each state of a message has its words", () => {
  assert.deepEqual(shown({ waitsBecause: { kind: "botOff" } }), ["Waiting", ["The bot is off."]]);
  assert.deepEqual(shown({}), ["Waiting", ["It goes out next."]]);
  assert.deepEqual(shown({ state: "sending", waysOut: [] }), ["Being sent", []]);
  assert.deepEqual(shown({ state: "arrived", waysOut: [] }), ["With the bot", []]);
  assert.deepEqual(shown({ state: "arrived", nextTryAtMilliseconds: later, reason: "error of the model: busy", tries: 1 }), ["With the bot", ["The app tries again at 2:30 PM.", "Reason: error of the model: busy"]]);
  assert.deepEqual(shown({ state: "unconfirmed", reason: "no proof that it arrived" }), ["Not confirmed", ["The bot may have received it. Look at its terminal.", "Reason: no proof that it arrived"]]);
  assert.match(String(shown({ state: "unconfirmed", waysOut: ["cancel", "newTerminal"] })[1]), /until you turn the bot off and on again/);
  assert.deepEqual(shown({ waitsBecause: { kind: "tooEarly", untilMilliseconds: later }, nextTryAtMilliseconds: later, tries: 2, reason: "the agent wasn't idle" })[1], ["The app tries again at 2:30 PM.", "Tried 2 times. The last answer: the agent wasn't idle"]);
  assert.match(String(shown({ tries: 1, reason: "the agent wasn't idle" })[1]), /Tried once\./);
});

test("a message says who wrote it, where and when, and a text that was cut says so", () => {
  const author = (changes: Partial<OpenDelivery>) => plain(deliveryText({ ...waiting, ...changes }, now).author);
  assert.equal(author({}), "You · 2:00 PM");
  assert.equal(author({ author: { kind: "app" } }), "The app · 2:00 PM");
  assert.equal(author({ author: { kind: "bot", bot: 2, name: "bia" }, roomName: "plans" }), "bia in plans · 2:00 PM");
  assert.equal(plain(timeText(new Date(2026, 0, 4, 15, 0).getTime(), now)), "Jan 4, 2026, 3:00 PM");
  assert.equal(plain(timeText(new Date(2025, 11, 5, 14, 0).getTime(), now)), "Dec 5, 2025, 2:00 PM");
  assert.equal(deliveryText({ ...waiting, text: "x".repeat(299) }, now).text.length, 299);
  assert.equal(deliveryText({ ...waiting, text: "x".repeat(300) }, now).text.at(-1), "…");
});

test("the page says how many messages wait outside the list", () => {
  const queue = { bot: 1, box: null, stoppedByFailures: null, deliveries: [{ ...waiting, state: "arrived" as const }, waiting] };
  assert.equal(hiddenText({ ...queue, waiting: 1 }), null);
  assert.equal(hiddenText({ ...queue, waiting: 2 }), "1 message more waits.");
  assert.equal(hiddenText({ ...queue, waiting: 4 }), "3 messages more wait.");
});

test("the pause says why, since when, and how many messages go out", () => {
  const pause = { sinceMilliseconds: now, because: "user", willGoOut: 2 } as const;
  assert.equal(plain(pauseText(pause, now)), "Paused since 2:00 PM. The bots end what they are doing, and nothing else goes out.");
  assert.match(pauseText({ ...pause, because: "firstStart" }, now), /They may be old/);
  assert.deepEqual([0, 1, 2].map((willGoOut) => goOnText({ ...pause, willGoOut })), ["Continue", "Continue and send 1 message", "Continue and send 2 messages"]);
});

test("the held box says what may be in it, and what to do first", () => {
  assert.match(boxText("stopped"), /stopped message/);
  assert.match(boxText("typed text"), /typed text or an open menu/);
  assert.match(boxText("unconfirmed message"), /wasn't confirmed/);
  assert.match(emptyText("t2"), /terminal t2: erase any text in its message box, and close any open menu/);
});

test("the cancel says what is lost, and that the next messages wait only in the same terminal", () => {
  assert.equal(cancelText(waiting), "The bot won't receive it.");
  const unconfirmed: OpenDelivery = { ...waiting, state: "unconfirmed" };
  assert.match(cancelText({ ...unconfirmed, waysOut: ["cancel", "newTerminal"] }), /may have received it, and the next messages wait until/);
  assert.match(cancelText(unconfirmed), /may have received it\.$/);
});

test("the cancel stops promising when the message goes out or leaves the list", () => {
  assert.match(cancelText({ ...waiting, state: "sending", waysOut: [] }), /is sending it to the bot now, so it can't/);
  assert.match(cancelText({ ...waiting, state: "arrived", waysOut: [] }), /already received it, so it can't/);
  assert.match(cancelText(null), /isn't in the list anymore\. The bot may have received it/);
});

test("false hc: the page pauses, cancels, continues and says that a box is empty", async (context) => {
  const session = fakeSession(context);
  const { folder } = session;
  ["ana", "bin"].forEach((name) => mkdirSync(`${folder}/${name}`));
  writeFileSync(`${folder}/bin/claude`, "#!/bin/sh\nexec sleep 60\n");
  chmodSync(`${folder}/bin/claude`, 0o700);
  const server = await run(context, session, { team: { folder: `${folder}/team` }, agents: { claude: [`${folder}/bin/claude`] } });
  const ask = (path: string, body?: unknown) => fetch(`${server.origin}${path}`, { method: "POST", headers: { Authorization: `Bearer ${server.token}`, Origin: server.origin, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const queue = (): QueueView | null => {
    const team = server.states.at(-1)?.team;
    return team?.kind === "ready" ? team.queue : null;
  };
  await ask("/api/team/projects", { name: "one", cardPrefix: "ONE" });
  await ask("/api/team/bots", { project: 1, name: "ana", agent: "claude", folder: `${folder}/ana`, description: "", reusesFolder: false });
  const write = (number: number) => ask("/api/team/messages", { request: `00000000-0000-4000-8000-00000000000${number}`, project: 1, to: [1], text: `message ${number}` });
  assert.deepEqual([(await write(1)).status, (await write(2)).status], [201, 201]);
  const done = { kind: "done", answer: null };
  assert.deepEqual(await changePause(ask, "pause"), done);
  await until(() => queue()?.pause?.because === "user" && queue()?.bots[0]?.deliveries.length === 2);
  assert.deepEqual(await cancelDelivery(ask, 1), done);
  await until(() => queue()?.bots[0]?.deliveries.length === 1);
  const repeated = await cancelDelivery(ask, 1);
  assert.equal(repeated.kind === "refused" && repeated.refusal.code, "not_cancelled");
  assert.deepEqual(await changePause(ask, "go-on"), done);
  await until(() => queue()?.pause === null);
  assert.deepEqual(queue()?.bots[0]?.deliveries.map(({ text, waitsBecause }) => [text, waitsBecause]), [["message 2", { kind: "botOff" }]]);
  const changed = await sayBoxIsEmpty(ask, 1, { address: "t1", createdAtMilliseconds: 1, seen: "old" });
  assert.equal(changed.kind === "refused" && changed.refusal.code, "box_changed");
});
