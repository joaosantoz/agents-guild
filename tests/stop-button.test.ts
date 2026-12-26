import assert from "node:assert/strict";
import test from "node:test";
import type { ConversationEntry } from "../contract/conversation.ts";
import type { StopTurnAnswer } from "../contract/team.ts";
import { createStop, lastStopOf, noteText } from "../web/conversation/stop.ts";
import type { Sent } from "../web/team/requests.ts";

type Answer = Sent<StopTurnAnswer>;
const said = (kind: StopTurnAnswer["kind"]): Answer => ({ kind: "done", answer: { kind } });
const refused = (code: string, message = "Nothing was pressed."): Answer => ({ kind: "refused", refusal: { code, message, address: null } });

function world(first: string | null = "a") {
  const asked: { readonly turn: string; readonly answer: (answer: Answer) => Promise<void> }[] = [];
  const timers = new Map<object, { readonly at: number; readonly run: () => void }>();
  let now = 0;
  const stop = createStop({
    request: (turn) => {
      const { promise, resolve } = Promise.withResolvers<Answer>();
      asked.push({ turn, answer: async (answer) => {
        resolve(answer);
        await new Promise(setImmediate);
      } });
      return promise;
    },
    after: (milliseconds, run) => {
      const id = {};
      timers.set(id, { at: now + milliseconds, run });
      return () => void timers.delete(id);
    },
    cell: (value) => ({ value }),
  });
  const show = (turn: string | null, state = "ready") => stop.follow({ stop: turn, state });
  show(first);
  return {
    stop,
    show,
    asked,
    answer: (answer: Answer) => asked.at(-1)?.answer(answer),
    pass: (milliseconds: number) => {
      now += milliseconds;
      [...timers].filter(([, { at }]) => at <= now).forEach(([id, { run }]) => {
        timers.delete(id);
        run();
      });
    },
    says: () => {
      const attempt = stop.attempt.value;
      return attempt?.kind === "note" ? noteText(attempt.note, "maple") : (attempt?.kind ?? null);
    },
  };
}

test("a press asks to stop the turn that the page showed, once until it ends", async () => {
  const { stop, asked, answer, says, show } = world();
  void stop.press("a");
  void stop.press("a");
  assert.equal(says(), "sending");
  await answer(said("pressed"));
  void stop.press("a");
  assert.deepEqual([says(), asked.map(({ turn }) => turn)], ["pressed", ["a"]]);
  show(null);
  assert.equal(says(), null);
});

test("a press for a turn that the page doesn't show anymore asks nothing", () => {
  const { stop, asked, show } = world();
  show("b");
  void stop.press("a");
  show(null);
  void stop.press("b");
  assert.deepEqual(asked, []);
});

test("a turn that had already ended says it until the next change of the bot, also when the page sees the end later", async () => {
  const { stop, answer, says, show } = world();
  void stop.press("a");
  await answer(said("ended"));
  assert.equal(says(), "maple had already finished.");
  show(null);
  assert.equal(says(), "maple had already finished.");
  show("b");
  assert.equal(says(), null);
});

test("the note of an ended turn leaves when the bot turns off", async () => {
  const { stop, answer, says, show } = world();
  void stop.press("a");
  show(null);
  await answer(said("ended"));
  assert.equal(says(), "maple had already finished.");
  show(null, "off");
  assert.equal(says(), null);
});

test("another turn says it while that turn runs, before or after the page sees it", async () => {
  const text = "maple had already finished that. Now it works on another message.";
  const late = world();
  void late.stop.press("a");
  await late.answer(said("anotherTurn"));
  late.show(null);
  assert.equal(late.says(), text);
  late.show("b");
  late.pass(1000);
  assert.equal(late.says(), text);
  late.show(null);
  assert.equal(late.says(), null);
  const early = world();
  void early.stop.press("a");
  early.show("b");
  await early.answer(said("anotherTurn"));
  assert.equal(early.says(), text);
  early.show("c");
  assert.equal(early.says(), null);
});

test("another turn that the page never sees doesn't keep its note", async () => {
  const { stop, answer, says, show, pass } = world();
  void stop.press("a");
  await answer(said("anotherTurn"));
  show(null);
  pass(5000);
  assert.equal(says(), null);
});

for (const kind of ["pressed", "unconfirmed"] as const) {
  test(`a turn that goes on for 5 seconds after "${kind}" isn't known to have stopped, and can be stopped again`, async () => {
    const { stop, answer, says, pass, asked, show } = world();
    void stop.press("a");
    await answer(said(kind));
    pass(4999);
    assert.equal(says(), "pressed");
    pass(1);
    assert.equal(says(), "It isn't sure that maple stopped.");
    void stop.press("a");
    assert.deepEqual([says(), asked.length], ["sending", 2]);
    await answer(said(kind));
    pass(5000);
    show(null);
    assert.equal(says(), null);
  });
}

test("a lost answer, and one that takes too long, say to look at the bot, and what arrives later changes nothing", async () => {
  const text = "The server didn't answer. Look at maple before you try again.";
  const lost = world();
  void lost.stop.press("a");
  await lost.answer(refused("no_answer"));
  assert.equal(lost.says(), text);
  const slow = world();
  void slow.stop.press("a");
  slow.pass(15_000);
  assert.equal(slow.says(), text);
  await slow.answer(said("pressed"));
  assert.equal(slow.says(), text);
});

test("a refusal has the words of the server while the turn is there", async () => {
  const { stop, answer, says, show } = world();
  void stop.press("a");
  await answer(refused("terminals_unavailable", "The terminal of this bot couldn't be read. Nothing was pressed."));
  assert.equal(says(), "The terminal of this bot couldn't be read. Nothing was pressed.");
  show(null, "asking");
  assert.equal(says(), null);
});

test("an answer about a turn that already left doesn't change the one that is there", async () => {
  const { stop, asked, says, show } = world();
  void stop.press("a");
  show("b");
  void stop.press("b");
  await asked[0]?.answer(said("ended"));
  assert.deepEqual([says(), asked.map(({ turn }) => turn)], ["sending", ["a", "b"]]);
});

test("nothing is said after the conversation closes", async () => {
  const { stop, answer, says } = world();
  void stop.press("a");
  stop.end();
  await answer(said("ended"));
  assert.equal(says(), null);
});

test("the last Stop of the conversation is known, and if something came after it", () => {
  const ended: ConversationEntry = { kind: "ended", id: "e", atMilliseconds: 1, how: "interrupted", reason: null, stoppedByUser: { card: null } };
  const typed: ConversationEntry = { kind: "typed", id: "t", atMilliseconds: 2, text: "t", cutFrom: null };
  const inTerminal: ConversationEntry = { kind: "ended", id: "x", atMilliseconds: 3, how: "interrupted", reason: null };
  assert.deepEqual([lastStopOf([typed]), lastStopOf([inTerminal]), lastStopOf([typed, ended]), lastStopOf([ended, typed])], [null, null, { entry: "e", isLast: true }, { entry: "e", isLast: false }]);
});
