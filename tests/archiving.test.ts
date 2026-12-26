import assert from "node:assert/strict";
import test from "node:test";
import type { ArchiveAnswer, BotWaitingAnswer, BringBackAnswer } from "../contract/team.ts";
import { type Archivable, type ArchivingOptions, archivedText, canArchive, cardsLine, createArchiving, lastArchivedFirst, ledBy, sinceText, waitingLines } from "../web/team/archive.ts";
import type { Sent } from "../web/team/requests.ts";

const nothing: BotWaitingAnswer = { cards: [], messagesOfUser: 0, otherMessages: 0, questions: 0, reminders: 0 };
const off: Archivable = { id: 1, project: 1, name: "Biscuit", lead: { bot: null }, state: { kind: "off", reason: null } };
const on = { ...off, state: { kind: "ready" } } as Archivable;
const archived = { ...off, archivedAtMilliseconds: 10 };
const done: Sent<null> = { kind: "done", answer: null };
const refused = (code: string, message = code): Sent<never> => ({ kind: "refused", refusal: { code, message } }) as Sent<never>;
const cardsOf = (count: number, open: readonly number[] = []) => Array.from({ length: count }, (_, at) => ({ key: `ORC-${at + 1}`, title: `card ${at + 1}`, hasOpenRun: open.includes(at + 1) }));
const turn = (): Promise<void> => new Promise((resolve) => void setImmediate(resolve));

function world(first: Archivable = off) {
  const state = {
    bots: [first] as readonly Archivable[],
    waiting: nothing as BotWaitingAnswer | null,
    now: 0,
    isLast: true,
    sent: [] as string[],
    turnOff: async (): Promise<Sent<null>> => done,
    archive: async (): Promise<Sent<ArchiveAnswer>> => ({ kind: "done", answer: { ended: nothing } }),
    bringBack: async (): Promise<Sent<BringBackAnswer>> => ({ kind: "done", answer: { messagesOfUser: 0 } }),
    onWait: () => {},
  };
  const cells: ArchivingOptions["cells"] = { question: { value: null }, notice: { value: null }, returning: { value: new Set() }, failed: { value: new Map() } };
  const said = (name: "turnOff" | "archive" | "bringBack") => (bot: number) => {
    state.sent.push(`${name} ${bot}`);
    return state[name]() as Promise<never>;
  };
  const archiving = createArchiving({
    bots: () => state.bots,
    waitingOf: async () => state.waiting,
    turnOff: said("turnOff"),
    archive: said("archive"),
    bringBack: said("bringBack"),
    hold: () => () => state.isLast,
    wait: async (milliseconds) => {
      state.now += milliseconds;
      state.onWait();
    },
    now: () => state.now,
    cells,
  });
  const show = (...bots: readonly Archivable[]): void => {
    state.bots = bots;
    archiving.follow();
  };
  return { state, cells, archiving, show, stepNow: () => cells.question.value?.step, kindNow: () => cells.notice.value?.kind };
}

test("the question has a line only for what applies", () => {
  assert.deepEqual([cardsLine(nothing), waitingLines(nothing, [])], [null, []]);
  assert.deepEqual(waitingLines({ cards: [], messagesOfUser: 2, otherMessages: 1, questions: 1, reminders: 2 }, ["Walter", "Moss"]), [
    "2 messages from you wait for its return.",
    "1 message from another bot or from the app is cancelled.",
    "Its question to you leaves the Inbox.",
    "2 reminders are cancelled.",
    "Walter and Moss answer to you meanwhile.",
  ]);
  assert.deepEqual(waitingLines({ cards: [], messagesOfUser: 1, otherMessages: 3, questions: 2, reminders: 1 }, ["Walter"]), [
    "1 message from you waits for its return.",
    "3 messages from other bots or from the app are cancelled.",
    "Its 2 questions to you leave the Inbox.",
    "1 reminder is cancelled.",
    "Walter answers to you meanwhile.",
  ]);
});

test("the first five cards have their keys, and the open work that ends is said", () => {
  assert.deepEqual(cardsLine({ ...nothing, cards: cardsOf(1) }), { before: "1 open card stays with it:", keys: ["ORC-1"], more: 0, after: "Nobody works on it until you give it to another bot." });
  const many = cardsLine({ ...nothing, cards: cardsOf(9, [2]) });
  assert.deepEqual([many?.before, many?.keys.length, many?.more], ["9 open cards stay with it:", 5, 4]);
  assert.equal(many?.after, "Nobody works on them until you give them to another bot. The open work on 1 of them is cancelled.");
  assert.match(cardsLine({ ...nothing, cards: cardsOf(1, [1]) })?.after ?? "", /The open work on it is cancelled\.$/);
  assert.match(cardsLine({ ...nothing, cards: cardsOf(2, [1, 2]) })?.after ?? "", /The open work on them is cancelled\.$/);
});

test("the last archived bot is the first, and an archived bot isn't led in the question", () => {
  const cedar = { ...archived, id: 2, name: "Cedar", archivedAtMilliseconds: 20, lead: { bot: 3 } };
  const maple = { ...off, id: 4, name: "Maple", lead: { bot: 3 } };
  assert.deepEqual(lastArchivedFirst([archived, maple, cedar]).map(({ id }) => id), [2, 1]);
  assert.deepEqual(ledBy(3, [archived, maple, cedar]), ["Maple"]);
  const at = new Date(2026, 11, 26, 14, 26).getTime();
  assert.equal(sinceText("Biscuit", at, at + 86_400_000 * 2).replaceAll("\u00a0", " "), "Biscuit is archived since Dec 26, 14:26.");
  assert.deepEqual([archivedText(at, at, 3), archivedText(at, at, 0), archivedText(at, at, null)], ["Archived 14:26 · 3 open cards", "Archived 14:26", "Archived 14:26"]);
});

test("a bot that is archived, being removed or turning off can't be archived", () => {
  assert.deepEqual([off, on, archived, { ...off, state: { kind: "removing" } }, { ...off, state: { kind: "turningOff" } }].map((bot) => canArchive(bot as Archivable)), [true, true, false, false, false]);
});

test("a bot that is off is archived without being turned off", async () => {
  const { state, cells, archiving } = world();
  await archiving.ask(1);
  assert.deepEqual(cells.question.value, { bot: 1, waiting: nothing, step: "asking", problem: "" });
  assert.equal(await archiving.confirm(), 1);
  assert.deepEqual([state.sent, cells.question.value, cells.notice.value?.text], [["archive 1"], null, "Biscuit is archived."]);
});

test("a bot that is on turns off first, and is archived only when it is off", async () => {
  const { state, cells, archiving } = world(on);
  await archiving.ask(1);
  const steps: (string | undefined)[] = [];
  state.onWait = () => {
    steps.push(cells.question.value?.step);
    state.bots = [state.now < 300 ? ({ ...on, state: { kind: "turningOff" } } as Archivable) : off];
  };
  state.archive = async () => {
    steps.push(cells.question.value?.step);
    return state.now < 1000 ? refused("still_closing") : { kind: "done", answer: { ended: nothing } };
  };
  assert.equal(await archiving.confirm(), 1);
  assert.deepEqual(state.sent, ["turnOff 1", "archive 1", "archive 1", "archive 1"]);
  assert.deepEqual([...new Set(steps)], ["turningOff", "archiving"]);
});

test("a bot that doesn't turn off isn't archived", async () => {
  const { state, cells, archiving } = world(on);
  await archiving.ask(1);
  state.turnOff = async () => refused("changing", "It is changing.");
  assert.equal(await archiving.confirm(), null);
  assert.deepEqual([cells.question.value?.step, cells.question.value?.problem], ["asking", "It is changing."]);
  state.turnOff = async () => done;
  assert.equal(await archiving.confirm(), null);
  assert.equal(cells.question.value?.problem, "It didn't turn off, so it isn't archived.");
  assert.deepEqual(state.sent, ["turnOff 1", "turnOff 1"]);
});

test("when only the second step fails, the question says that the bot is off and not archived", async () => {
  const { state, cells, archiving } = world(on);
  await archiving.ask(1);
  state.turnOff = async () => {
    state.bots = [off];
    return done;
  };
  state.archive = async () => refused("model_changing", "Its model is changing.");
  assert.equal(await archiving.confirm(), null);
  assert.equal(cells.question.value?.problem, "Biscuit is off, and not archived. Its model is changing.");
  assert.equal(state.sent.length, 2, "only what passes by itself is tried again");
  assert.equal(await archiving.confirm(), null);
  assert.equal(cells.question.value?.problem, "Its model is changing.");
  assert.deepEqual(state.sent, ["turnOff 1", "archive 1", "archive 1"]);
});

test("a lost answer says that it is safe to try again, and one that the state shows as done is done", async () => {
  const { state, cells, archiving } = world();
  await archiving.ask(1);
  state.archive = async () => refused("no_answer");
  assert.equal(await archiving.confirm(), null);
  assert.equal(cells.question.value?.problem, "The server didn't answer. It is safe to try again.");
  state.archive = async () => {
    state.bots = [archived];
    return refused("no_answer");
  };
  assert.equal(await archiving.confirm(), 1);
  assert.equal(cells.question.value, null);
});

test("what changed since the question is shown, and needs another click", async () => {
  const { state, cells, archiving } = world(on);
  await archiving.ask(1);
  state.waiting = { ...nothing, reminders: 1 };
  assert.equal(await archiving.confirm(), null);
  assert.deepEqual([state.sent, cells.question.value?.waiting?.reminders, cells.question.value?.problem], [[], 1, "What waits for it changed. Look at it again."]);
});

test("a question that comes late, or for an archived bot, doesn't open", async () => {
  const { state, cells, archiving } = world();
  state.isLast = false;
  await archiving.ask(1);
  assert.equal(cells.question.value, null);
  state.isLast = true;
  state.bots = [archived];
  await archiving.ask(1);
  assert.equal(cells.question.value, null);
});

test("the question closes when another page archives or removes the bot, and never in the middle of its own work", async () => {
  const { state, cells, archiving, show, stepNow } = world();
  await archiving.ask(1);
  show(archived);
  assert.equal(cells.question.value, null);
  state.bots = [off];
  await archiving.ask(1);
  show();
  assert.equal(cells.question.value, null);
  state.bots = [off];
  await archiving.ask(1);
  const held = Promise.withResolvers<Sent<ArchiveAnswer>>();
  state.archive = () => held.promise;
  const confirmed = archiving.confirm();
  await turn();
  archiving.close();
  show(archived);
  assert.equal(stepNow(), "archiving");
  assert.equal(await archiving.confirm(), null);
  held.resolve({ kind: "done", answer: { ended: nothing } });
  assert.equal(await confirmed, 1);
  assert.deepEqual(state.sent, ["archive 1"]);
});

test("a bot comes back once for two clicks, and says how many messages wait", async () => {
  const { state, cells, archiving } = world(archived);
  state.bringBack = async () => ({ kind: "done", answer: { messagesOfUser: 2 } });
  assert.deepEqual(await Promise.all([archiving.comeBack(1), archiving.comeBack(1)]), [true, false]);
  assert.deepEqual([state.sent, cells.returning.value.size, cells.notice.value?.text], [["bringBack 1"], 0, "Biscuit is back, turned off. 2 messages wait for it."]);
});

test("a bot that doesn't come back says why, and a removed one is never back", async () => {
  const { state, cells, archiving } = world(archived);
  state.bringBack = async () => refused("no_answer");
  assert.equal(await archiving.comeBack(1), false);
  assert.equal(cells.failed.value.get(1), "The server didn't answer. It is safe to try again.");
  state.bots = [];
  state.bringBack = async () => refused("bot_not_found", "This bot doesn't exist.");
  assert.equal(await archiving.comeBack(1), false);
  assert.deepEqual([cells.failed.value.get(1), cells.notice.value], ["This bot doesn't exist.", null]);
});

test("a notice waits for the state of the team, and ends when it isn't true any more", async () => {
  const { cells, archiving, show, kindNow } = world();
  await archiving.ask(1);
  await archiving.confirm();
  show(off);
  assert.equal(kindNow(), "archived");
  show(archived);
  assert.equal(kindNow(), "archived");
  show(off);
  assert.equal(cells.notice.value, null);
  show(archived);
  await archiving.comeBack(1);
  show(archived);
  assert.equal(kindNow(), "back");
  show(off);
  assert.equal(kindNow(), "back");
  show(on);
  assert.equal(cells.notice.value, null);
});
