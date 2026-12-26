import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import test from "node:test";
import type { NewMessageRequest, OpenDelivery, QueueView, WaitReason } from "../contract/queue.ts";
import { keptDraft } from "../web/drafts.ts";
import { createLetter, type Letter, letterText } from "../web/team/letter.ts";
import { ignoreRepeat } from "../web/held-key.ts";
import { boxNotice, cancelText, deliveryText, giveUpText, goOnText, heldDelivery, heldPairOf, heldText, hiddenText, pauseAllText, pauseText, sendAgainText, timeText, waitText, workText } from "../web/team/queue-text.ts";
import { cancelDelivery, changePause, changeTry, goOnAfterFailures, releasePair, sayBoxIsEmpty, sendAgainAfterWarning } from "../web/team/requests.ts";
import { memory } from "./memory-storage.ts";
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
  [{ kind: "twoFailedTurns" }, 'The last two turns of this bot failed, so only what you write to it goes out. When one of your messages ends well, the others go too. Press "Go on" to let them go out before that.'],
  [{ kind: "inLine" }, "Other messages go first."],
  [{ kind: "waitsTurn", for: 1, untilMilliseconds: null }, "Another bot has the turn in the room."],
  [{ kind: "modelChange", untilMilliseconds: 5 }, "The bot changes its model or effort first."],
  [{ kind: "boxMayHaveText", because: "stopped" }, "The message box of the bot may have text."],
  [{ kind: "terminal", because: "unreachable" }, "The machine of its terminal isn't connected."],
  [{ kind: "terminal", because: "notStartedAsAgent" }, "Its terminal didn't start as an agent."],
  [{ kind: "terminal", because: "ownedByAnotherServer" }, "Another server owns its terminal."],
  [{ kind: "terminal", because: "outlivesItsProgram" }, "Its terminal stays open after its agent ends."],
  [{ kind: "terminal", because: "programNotRunning" }, "Its agent isn't running."],
  [{ kind: "terminal", because: "unknown" }, "The app doesn't know enough about its terminal."],
  [{ kind: "terminal", because: "anotherTerminal" }, "Its terminal isn't the one that the app opened."],
  [{ kind: "tooEarly", untilMilliseconds: later }, "The app tries again at 14:30."],
  [{ kind: "limit", untilMilliseconds: later, nextAtMilliseconds: later }, "Its agent reached its limit. It goes out at 14:30."],
  [{ kind: "limitOfPair", untilMilliseconds: later }, "These two bots wrote too many messages in the last hour. It can go out at 14:30."],
  [{ kind: "pairHeld", sinceMilliseconds: now }, 'These two bots wrote too many messages, so the app holds what they write to each other since 14:00. Write to one of them or press "Release", and they go on.'],
];
reasons.forEach(([reason, text]) => test(`a message that waits says why: ${reason.kind}${"because" in reason ? `, ${reason.because}` : ""}`, () => assert.equal(plain(waitText(reason, now)), text)));

test("a reason that the page doesn't know has a general sentence", () => {
  const unknown = [{ kind: "new" }, { kind: "terminal", because: "new" }] as unknown as readonly WaitReason[];
  unknown.forEach((reason) => assert.match(waitText(reason, now), /doesn't know/));
  assert.match(boxNotice("new" as "stopped", "pebble").first, /may still have text/);
  assert.match(String(deliveryText({ ...waiting, waitsBecause: unknown[0] ?? null }, now).notes), /doesn't know/);
});

const shown = (changes: Partial<OpenDelivery>) => {
  const { state, notes } = deliveryText({ ...waiting, waitsBecause: null, ...changes }, now);
  return [state, notes.map(plain)];
};

test("a message that waits for its turn after a limit says that the bots take turns", () => {
  assert.match(waitText({ kind: "limit", untilMilliseconds: null, nextAtMilliseconds: later }, now), /ended, and the bots go on one at a time/);
});

test("each state of a message has its words", () => {
  assert.deepEqual(shown({ waitsBecause: { kind: "botOff" } }), ["Waiting", ["The bot is off."]]);
  assert.deepEqual(shown({}), ["Waiting", ["It goes out next."]]);
  assert.deepEqual(shown({ state: "sending", waysOut: [] }), ["Being sent", []]);
  assert.deepEqual(shown({ state: "arrived", waysOut: [] }), ["With the bot", []]);
  assert.deepEqual(shown({ state: "arrived", nextTryAtMilliseconds: later, reason: "error of the model: busy", tries: 1 }), ["With the bot", ["The app tries again at 14:30.", "Reason: error of the model: busy"]]);
  assert.deepEqual(shown({ state: "unconfirmed", reason: "no proof that it arrived" }), ["Not confirmed", ["The bot may have received it. Look at its terminal.", "Reason: no proof that it arrived"]]);
  assert.match(String(shown({ state: "unconfirmed", waysOut: ["cancel", "newTerminal"] })[1]), /until you turn the bot off and on again/);
  assert.deepEqual(shown({ waitsBecause: { kind: "tooEarly", untilMilliseconds: later }, nextTryAtMilliseconds: later, tries: 2, reason: "the agent wasn't idle" })[1], ["The app tries again at 14:30.", "Tried 2 times. The last answer: the agent wasn't idle"]);
  assert.match(String(shown({ tries: 1, reason: "the agent wasn't idle" })[1]), /Tried once\./);
});

test("a message says who wrote it, where and when, and a text that was cut says so", () => {
  const author = (changes: Partial<OpenDelivery>) => plain(deliveryText({ ...waiting, ...changes }, now).author);
  assert.equal(author({}), "You · 14:00");
  assert.equal(author({ author: { kind: "app" } }), "The app · 14:00");
  assert.equal(author({ author: { kind: "bot", bot: 2, name: "bay" }, roomName: "plans" }), "bay in plans · 14:00");
  assert.equal(plain(timeText(new Date(2026, 0, 4, 15, 0).getTime(), now)), "Jan 4, 2026, 15:00");
  assert.equal(plain(timeText(new Date(2025, 11, 5, 14, 0).getTime(), now)), "Dec 5, 2025, 14:00");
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
  assert.equal(plain(pauseText(pause, now)), "Paused since 14:00. The bots end what they are doing, and nothing else goes out.");
  assert.match(pauseText({ ...pause, because: "firstStart" }, now), /They may be old/);
  assert.deepEqual([0, 1, 2].map((willGoOut) => goOnText({ ...pause, willGoOut })), ["Resume", "Resume and send 1 message", "Resume and send 2 messages"]);
  assert.deepEqual([0, 1, 2].map(pauseAllText), ["Pause all the bots", "Pause all the bots", "Pause all the bots of every project"]);
  assert.deepEqual([workText(1, 0), workText(2, 1), workText(20, 7)], ["1 bot. None works now.", "2 bots. 1 works now.", "20 bots. 7 work now."]);
});

test("a lost answer of the pause can be asked again", async () => {
  const sent = await changePause(() => Promise.reject(new Error("no server")), "pause");
  assert.equal(sent.kind === "refused" && sent.refusal.message, "The server didn't answer. It is safe to try again.");
});

test("a key that is held presses the button only once", () => {
  let stopped = 0;
  for (const repeat of [false, true, true]) ignoreRepeat({ repeat, preventDefault: () => void (stopped += 1) });
  assert.equal(stopped, 2);
});

test("the held box says what may be in it, and what to do first", () => {
  assert.deepEqual(boxNotice("stopped", "pebble"), { first: "The message box of pebble may still have the stopped message.", next: 'Look at its terminal, erase what is there and close any open menu. Then press "The box is empty".' });
  assert.equal(boxNotice("typed text", "pebble").first, "The message box of pebble may still have text.");
  assert.equal(boxNotice("unconfirmed message", "pebble").first, "The message box of pebble may still have the message that wasn't confirmed.");
});

test("the message that the box holds says what to look at, and what goes after the button", () => {
  assert.deepEqual(heldText("unconfirmed message", "Walter"), {
    first: "Not sent yet. Look at the terminal of Walter first.",
    next: 'Its message box may still have the message that wasn\'t confirmed. Erase it and close any open menu, then press "The box is empty", and this message goes.',
    care: "Text that stays there goes out together with this message.",
  });
  assert.match(heldText("stopped", "Walter").next, /^Its message box may still have the stopped message\. Erase it/);
  assert.match(heldText("typed text", "Walter").next, /^Its message box may still have text\. Erase it/);
  const held: OpenDelivery = { ...waiting, id: 2, waitsBecause: { kind: "boxMayHaveText", because: "stopped" } };
  assert.equal(heldDelivery([waiting, { ...held, id: 5, state: "unconfirmed" }, held, { ...held, id: 3 }])?.id, 2);
  assert.equal(heldDelivery([waiting]), null);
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

test("sending again warns that the message can arrive twice, and stops when it isn't in doubt", () => {
  const doubt: OpenDelivery = { ...waiting, state: "unconfirmed", waysOut: ["cancel", "sendAgain"] };
  assert.match(sendAgainText(doubt), /receives it twice\.$/);
  assert.match(sendAgainText({ ...doubt, waysOut: ["cancel", "sendAgain", "newTerminal"] }), /twice\. The new one waits until you look at the terminal and say that its message box is empty/);
  assert.match(sendAgainText({ ...doubt, state: "arrived", waysOut: [] }), /isn't in doubt anymore/);
  assert.match(sendAgainText(null), /isn't in the list anymore/);
});

test("giving up says how the message ends, and stops when no try waits", () => {
  assert.match(giveUpText({ ...waiting, state: "arrived", waysOut: ["tryNow", "giveUp"] }), /ends as failed/);
  assert.match(giveUpText({ ...waiting, state: "arrived", waysOut: [] }), /nothing to give up/);
  assert.match(giveUpText(null), /isn't in the list anymore/);
});

test("only a message of a held pair can release it, with the time that the page showed", () => {
  const held: OpenDelivery = { ...waiting, author: { kind: "bot", bot: 2, name: "bay" }, waitsBecause: { kind: "pairHeld", sinceMilliseconds: 5 } };
  assert.deepEqual(heldPairOf(held), { other: 2, heldAtMilliseconds: 5 });
  assert.equal(heldPairOf({ ...held, waitsBecause: { kind: "limitOfPair", untilMilliseconds: 5 } }), null);
  assert.equal(heldPairOf({ ...held, author: { kind: "user" } }), null);
});

const draftIn = (storage: Storage) => keptDraft({ team: "team", kind: "bot", id: 1 }, () => storage, () => 1, () => {});

function letterTo(...answers: readonly (Response | Error)[]) {
  const asked: { readonly request: string; readonly text: string }[] = [];
  const letters: Letter[] = [];
  const left = [...answers];
  let ids = 0;
  const ask = async (_path: string, body?: unknown) => {
    asked.push(body as (typeof asked)[number]);
    const answer = left.shift();
    if (!answer || answer instanceof Error) throw answer;
    return answer;
  };
  const letter = createLetter(ask, { id: 1, project: 1 }, draftIn(memory()), () => `id ${(ids += 1)}`, (next) => letters.push(next));
  return { letter, asked, last: () => letters.at(-1) };
}
const saved = () => Response.json({ message: 1 }, { status: 201 });
const failed = (status: number, code = "example") => Response.json({ error: { code, message: "Example." } }, { status });

test("a message without an answer keeps its identifier and its text when it is tried again", async () => {
  for (const lost of [new Error("lost"), failed(500)]) {
    const { letter, asked, last } = letterTo(lost, new Error("lost"), saved(), saved());
    await letter.send("one");
    assert.deepEqual(last(), { kind: "unknown", reason: null });
    await letter.send("changed");
    await letter.send("one");
    assert.deepEqual(last(), { kind: "saved" });
    await letter.send("two");
    assert.deepEqual(asked.map(({ request, text }) => [request, text]), [["id 1", "one"], ["id 1", "one"], ["id 1", "one"], ["id 2", "two"]]);
  }
});

function silentLetter() {
  const letters: Letter[] = [];
  const answers: ((response: Response) => void)[] = [];
  const asked: NewMessageRequest[] = [];
  const timers = new Map<number, () => void>();
  const kept = memory();
  let ids = 0;
  const letter = createLetter(
    (_path, body) => {
      asked.push(body as NewMessageRequest);
      return new Promise((resolve) => answers.push(resolve));
    },
    { id: 1, project: 1 },
    draftIn(kept),
    () => `id ${(ids += 1)}`,
    (next) => letters.push(next),
    (milliseconds, work) => {
      timers.set(milliseconds, work);
      return () => void timers.delete(milliseconds);
    },
  );
  const answer = async (index: number, response: Response) => {
    answers[index]?.(response);
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { letter, asked, answer, letters, last: () => letters.at(-1), wait: (milliseconds = 10_000) => timers.get(milliseconds)?.() };
}

test("a message without an answer for 10 s can be tried again, and the first answer still counts", async () => {
  const { letter, asked, answer, letters, last, wait } = silentLetter();
  void letter.send("one");
  assert.equal(letterText(last() ?? assert.fail()), "");
  wait(1000);
  assert.equal(letterText(last() ?? assert.fail()), "Saving…");
  wait();
  assert.deepEqual(last(), { kind: "unknown", reason: null });
  void letter.send("one");
  assert.deepEqual([last(), asked.map(({ request }) => request)], [{ kind: "sending", isLong: true }, ["id 1", "id 1"]]);
  await answer(0, saved());
  assert.deepEqual(last(), { kind: "saved" });
  const { length } = letters;
  await answer(1, failed(500));
  assert.equal(letters.length, length);
});

test("a late answer empties a message that is edited as a new one only while nothing was written", async () => {
  for (const [text, end] of [[null, "saved"], ["one more", "writing"]] as const) {
    const { letter, answer, last, wait } = silentLetter();
    void letter.send("one");
    wait();
    letter.writeAnother();
    if (text) letter.write(text);
    await answer(0, saved());
    assert.equal(last()?.kind, end);
  }
});

test("after a doubt, only an answer about the message itself proves that nothing was saved", async () => {
  for (const status of [401, 403, 404]) {
    const { letter, asked, last } = letterTo(new Error("lost"), failed(status), saved());
    await letter.send("one");
    await letter.send("one");
    assert.deepEqual(last(), { kind: "unknown", reason: "Example." });
    assert.match(letterText(last() ?? assert.fail()), /^Example\. The page still doesn't know if the message was saved\. Look at the messages of the bot/);
    await letter.send("one");
    assert.deepEqual([last(), new Set(asked.map(({ request }) => request)).size], [{ kind: "saved" }, 1]);
  }
  for (const code of ["bot_not_found", "invalid_text"]) {
    const { letter, last } = letterTo(new Error("lost"), failed(400, code));
    await letter.send("one");
    await letter.send("one");
    assert.deepEqual(last(), { kind: "refused", reason: "Example." });
  }
});

test("a refused message and one written after a doubt have a new identifier", async () => {
  const { letter, asked, last } = letterTo(failed(400), new Error("lost"), saved());
  await letter.send("one");
  assert.deepEqual(last(), { kind: "refused", reason: "Example." });
  await letter.send("two");
  letter.writeAnother();
  assert.deepEqual(last(), { kind: "writing" });
  await letter.send("three");
  assert.deepEqual(asked.map(({ request, text }) => [request, text]), [["id 1", "one"], ["id 2", "two"], ["id 3", "three"]]);
});

test("a second press while a message is saved, and an empty text, send nothing", async () => {
  const { letter, asked } = letterTo(saved(), saved());
  await letter.send("  ");
  await Promise.all([letter.send("one"), letter.send("one")]);
  assert.equal(asked.length, 1);
});

test("each answer to a message has its words", () => {
  assert.match(letterText({ kind: "unknown", reason: null }), /^The server didn't answer\. It is safe to try again\.$/);
  assert.match(letterText({ kind: "saved" }), /^Saved\./);
  assert.equal(letterText({ kind: "refused", reason: "Example." }), "Example. Nothing was saved.");
});

test("false hc: the page pauses, cancels, continues and says that a box is empty", async (context) => {
  const session = fakeSession(context);
  const { folder } = session;
  ["ant", "bin"].forEach((name) => mkdirSync(`${folder}/${name}`));
  writeFileSync(`${folder}/bin/claude`, "#!/bin/sh\nexec sleep 60\n");
  chmodSync(`${folder}/bin/claude`, 0o700);
  const server = await run(context, session, { team: { folder: `${folder}/team` }, agents: { claude: [`${folder}/bin/claude`] } });
  const ask = (path: string, body?: unknown) => fetch(`${server.origin}${path}`, { method: "POST", headers: { Authorization: `Bearer ${server.token}`, Origin: server.origin, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const queue = (): QueueView | null => {
    const team = server.states.at(-1)?.team;
    return team?.kind === "ready" ? team.queue : null;
  };
  await ask("/api/team/projects", { name: "one", cardPrefix: "ONE" });
  await ask("/api/team/bots", { project: 1, name: "ant", agent: "claude", folder: `${folder}/ant`, description: "", reusesFolder: false });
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
  const refusals = await Promise.all([changeTry(ask, 2, "try-now"), changeTry(ask, 2, "give-up"), sendAgainAfterWarning(ask, 2), goOnAfterFailures(ask, 1, 5), releasePair(ask, 1, { other: 2, heldAtMilliseconds: 5 })]);
  assert.deepEqual(refusals.map((sent) => sent.kind === "refused" && sent.refusal.code), ["not_trying", "not_trying", "not_in_doubt", "bot_changed", "pair_not_held"]);
  const shownLetters: Letter[] = [];
  const letter = createLetter(ask, { id: 1, project: 1 }, draftIn(memory()), () => crypto.randomUUID(), (next) => shownLetters.push(next));
  await letter.send("from the page");
  await letter.send("a\u001bb");
  assert.deepEqual(shownLetters.map(({ kind }) => kind), ["sending", "saved", "sending", "refused"]);
  await until(() => queue()?.bots[0]?.deliveries.at(-1)?.text === "from the page");
});
