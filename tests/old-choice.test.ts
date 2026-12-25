import assert from "node:assert/strict";
import test from "node:test";
import type { OldConversationsAnswer, StartBotRequest } from "../contract/old-conversations.ts";
import { createOldModel, type Facts } from "../web/old/model.ts";
import type { Answered, Refused } from "../web/old/requests.ts";
import { missingTexts, needsChoice, problemOf, rowText, waitingText } from "../web/old/text.ts";

const now = new Date(2026, 11, 25, 13, 0).getTime();
const at = (day: number, hour: number, minute: number) => new Date(2026, 11, day, hour, minute).getTime();
const refused = (code: string, details: Partial<Refused> = {}) => ({ kind: "refused", refused: { code, message: `the server says ${code}`, address: null, bot: null, holder: null, ...details } }) as const;
const done = { kind: "done", answer: null } as const;
const listOf = (changes: Partial<OldConversationsAnswer> = {}): Answered<OldConversationsAnswer> => ({ kind: "done", answer: { present: null, conversations: [{ id: "one", lastMessage: null }], unreadable: 0, hasMore: false, ...changes } });

function world({ isOn = false, isWorking = false }: Partial<Facts> = {}) {
  const calls: string[] = [];
  const state = {
    facts: { name: "maple", isOn, isWorking } as Facts,
    lists: listOf(),
    starts: [] as Answered<null>[],
    onList: () => {},
    holdList: null as Promise<void> | null,
    stopRefusal: null as string | null,
  };
  const start = async (_: number, { conversation, isConfirmed }: StartBotRequest) => {
    calls.push(`start ${conversation} ${isConfirmed}`);
    const answer = state.starts.shift() ?? done;
    if (answer.kind === "done") state.facts = { ...state.facts, isOn: true };
    return answer;
  };
  const model = createOldModel(1, {
    requests: {
      list: async () => {
        calls.push("list");
        state.onList();
        await state.holdList;
        return state.lists;
      },
      start,
      stop: async () => {
        calls.push("stop");
        if (state.stopRefusal) return { kind: "refused", refusal: { code: "x", message: state.stopRefusal, address: null } } as const;
        state.facts = { ...state.facts, isOn: false };
        return done;
      },
    },
    cell: (value) => ({ value }),
    factsOf: () => state.facts,
    nameOf: (bot) => (bot === 2 ? "Juniper" : null),
    wait: async () => void calls.push("wait"),
  });
  return { model, state, calls };
}

test("a row says the day, the hour and who wrote the last message", () => {
  const row = (atMilliseconds: number, author: "bot" | "user") => rowText({ id: "one", lastMessage: { author, atMilliseconds, text: "Done." } }, "Walter", now);
  assert.deepEqual(row(at(25, 9, 12), "bot"), { when: "Today, 09:12", author: "from Walter", text: "Done." });
  assert.deepEqual([row(at(24, 18, 40), "user").when, row(at(24, 18, 40), "user").author, row(at(10, 11, 3), "bot").when], ["Yesterday, 18:40", "to Walter", "Dec 10, 11:03"]);
  assert.deepEqual(rowText({ id: "one", lastMessage: null }, "Walter", now), { when: "No date", author: null, text: null });
});

test("the choice says what isn't in the list, and which messages wait", () => {
  assert.deepEqual(missingTexts({ unreadable: 0, hasMore: false }), []);
  assert.deepEqual(missingTexts({ unreadable: 1, hasMore: true }), ["1 file couldn't be read, so it isn't here.", "The folder has older conversations that aren't here."]);
  assert.deepEqual(missingTexts({ unreadable: 2, hasMore: false }), ["2 files couldn't be read, so they aren't here."]);
  assert.equal(waitingText(0, "Walter"), null);
  assert.equal(waitingText(1, "Walter"), "1 message waits, and goes as soon as Walter is ready. After that, you can't choose again.");
  assert.equal(waitingText(3, "Walter"), "3 messages wait, and go as soon as Walter is ready. After that, you can't choose again.");
});

test("what is wrong with one conversation stays below it, and the rest above the list", () => {
  const shown = (one: ReturnType<typeof refused>) => problemOf(one.refused, "one", (bot) => (bot === 2 ? "Juniper" : null));
  assert.deepEqual(shown(refused("conversation_open", { holder: { process: 48213, folder: "/w/walter" } })), { text: "It is open in another program: process 48213, in /w/walter. Close it there, and choose it again. This app doesn't close it.", row: "one", address: null });
  assert.deepEqual([shown(refused("conversation_of_bot", { bot: 2 })).text, shown(refused("conversation_of_bot", { bot: 3 })).text], ["This conversation is of Juniper.", "the server says conversation_of_bot"]);
  assert.deepEqual(shown(refused("agent_in_folder", { address: "w1" })), { text: "the server says agent_in_folder", row: null, address: "w1" });
});

test("a plain start that needs a choice leads to it, and any other refusal doesn't", () => {
  const can = { canChooseConversation: true };
  assert.deepEqual(["conversation_not_chosen", "confirmation_needed", "conversation_missing", "still_closing"].map((code) => needsChoice(code, null)), [true, true, true, false]);
  assert.deepEqual([needsChoice("conversation_unreadable", can), needsChoice("conversation_unreadable", { canChooseConversation: false })], [true, false]);
});

test("a folder without old conversations offers no choice, and one with a file that can't be read does", async () => {
  const { model, state } = world();
  const offers = async (list: Answered<OldConversationsAnswer>) => {
    state.lists = list;
    await model.read();
    return [model.reading.value.kind, model.hasChoice()];
  };
  assert.deepEqual(await offers(listOf({ conversations: [] })), ["read", false]);
  assert.deepEqual(await offers(listOf({ conversations: [], present: { id: "new", isNew: true } })), ["read", false]);
  assert.deepEqual(await offers(listOf({ conversations: [], unreadable: 1 })), ["read", true]);
  assert.deepEqual(await offers(listOf({ conversations: [], hasMore: true })), ["read", true]);
  assert.deepEqual(await offers(refused("conversation_not_offered")), ["notOffered", false]);
  assert.deepEqual(await offers({ kind: "noAnswer" }), ["failed", true]);
});

test("an old conversation starts only after the user confirms, and a new one at once", async () => {
  const { model, state, calls } = world();
  state.starts = [refused("confirmation_needed")];
  assert.equal(await model.choose("one"), false);
  assert.equal(model.question.value, "one");
  assert.equal(await model.confirm(), true);
  assert.deepEqual([calls, model.question.value], [["start one false", "start one true"], null]);
  const other = world();
  assert.equal(await other.model.choose(null), true);
  assert.deepEqual(other.calls, ["start null false"]);
});

test("with the bot on, an old conversation asks first, and nothing changes until the answer", async () => {
  const { model, calls } = world({ isOn: true });
  model.open();
  assert.equal(await model.choose("one"), false);
  model.cancel();
  assert.deepEqual([calls, model.question.value, model.isOpen.value], [[], null, true]);
  await model.choose("one");
  assert.equal(await model.confirm(), true);
  assert.deepEqual([calls, model.isOpen.value], [["list", "stop", "start one true"], false]);
});

test("a bot that began to work, or got its first message, is never turned off", async () => {
  const { model, state, calls } = world({ isOn: true });
  model.open();
  state.onList = () => (state.facts = { ...state.facts, isWorking: true });
  assert.equal(await model.choose(null), false);
  assert.deepEqual([calls, model.problem.value?.text, model.isOpen.value], [["list"], "maple is working. Turn it off to choose another.", true]);
  const begun = world({ isOn: true });
  begun.model.open();
  begun.state.lists = refused("conversation_not_offered");
  assert.equal(await begun.model.choose(null), false);
  assert.deepEqual([begun.calls, begun.model.problem.value?.text, begun.model.isOpen.value], [["list"], "the server says conversation_not_offered", false]);
});

test("a start refused after the bot was turned off says why below the row, and the choice stays", async () => {
  const { model, state, calls } = world({ isOn: true });
  state.starts = [refused("still_closing"), refused("conversation_open", { holder: { process: 7, folder: "/w" } })];
  model.open();
  await model.choose("one");
  assert.equal(await model.confirm(), false);
  assert.deepEqual(calls, ["list", "stop", "start one true", "wait", "start one true"]);
  assert.deepEqual([model.problem.value?.row, model.isSending.value, state.facts.isOn], ["one", false, false]);
  await model.read();
  assert.equal(model.problem.value, null);
});

test("a second click while the server answers sends nothing, and a lost answer says so", async () => {
  const { model, state, calls } = world();
  state.starts = [{ kind: "noAnswer" }];
  const first = model.choose("one");
  assert.equal(await model.choose(null), false);
  await first;
  assert.deepEqual(calls, ["start one false", "list"]);
  assert.equal(model.problem.value?.text, "The server didn't answer. Look at the bot before you try again.");
});

test("a list that arrives late never replaces a newer one", async () => {
  const { model, state } = world();
  const late = Promise.withResolvers<void>();
  state.holdList = late.promise;
  const first = model.read();
  state.holdList = null;
  state.lists = listOf({ conversations: [] });
  await model.read();
  state.lists = listOf();
  late.resolve();
  await first;
  assert.equal(model.hasChoice(), false);
});

test("when the server refuses to turn the bot off, no choice is sent", async () => {
  const { model, state, calls } = world({ isOn: true });
  state.stopRefusal = "the server says no";
  model.open();
  assert.equal(await model.choose(null), false);
  assert.deepEqual([calls, model.problem.value?.text, state.facts.isOn], [["list", "stop"], "the server says no", true]);
});

test("the first message closes the choice with the reason, but never a choice that is closed or being sent", async () => {
  const { model, state, calls } = world({ isOn: true });
  state.lists = refused("conversation_not_offered");
  await model.leave();
  assert.deepEqual([calls, model.problem.value], [[], null]);
  model.open();
  const late = Promise.withResolvers<void>();
  state.lists = listOf();
  state.holdList = late.promise;
  const sending = model.choose(null);
  await model.leave();
  assert.deepEqual([calls, model.isOpen.value], [["list"], true]);
  late.resolve();
  assert.equal(await sending, true);
  state.holdList = null;
  state.lists = refused("conversation_not_offered");
  model.open();
  await model.leave();
  assert.deepEqual([model.isOpen.value, model.problem.value?.text], [false, "the server says conversation_not_offered"]);
});
