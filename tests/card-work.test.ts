import assert from "node:assert/strict";
import test from "node:test";
import { alreadyAnsweredText } from "../web/board/already-answered.ts";
import type { CardAnswer, CardChangeView, CardDetailsView } from "../contract/board.ts";
import type { BotView } from "../contract/team.ts";
import type { CheckAnswer, CheckView } from "../contract/checks.ts";
import type { CardWork, LineWork } from "../contract/work.ts";
import { checkText, nextCheck, savedText } from "../web/board/check-text.ts";
import { createBoardModel } from "../web/board/model.ts";
import type { BoardRequests, Sent } from "../web/board/requests.ts";
import { afterRefusal } from "../web/board/saved-check.ts";
import { reasonOf } from "../web/board/text.ts";
import { endedWaitText, startsLaterText, waitLineText, waitText } from "../web/board/wait-text.ts";
import { openCardsOf } from "../web/team/open-cards.ts";
import { canCancel, changeBotText, isRunGoingOn, lineText, nextCommand, obstacleOf, questionOf, removalText, startNotes, statusOf, statusOfCard, stepOf, textsOfBot, workOfBot } from "../web/board/work.ts";
import { noLook, noModel, nothingSaid } from "./models.ts";

const minute = 60_000;
const now = new Date(2026, 4, 6, 14, 32).getTime();
const by = { run: 3, delivery: 9, bot: { id: 1, name: "maple", isRemoved: false } } as const;
const works = [{ kind: "command", name: "npm test", startedAtMilliseconds: now - 2 * minute }, { kind: "subagent", name: null, startedAtMilliseconds: now - minute }] as const;
const ended = { endedAtMilliseconds: now } as const;
const asks = { ...by, kind: "needsUser", sinceMilliseconds: now, question: 5, text: "Red?", hasNewerResult: false } as const;
const waits = { ...by, kind: "waitsForBot", canCancel: true } as const;
const working = { ...by, kind: "working", sinceMilliseconds: now - 12 * minute } as const;
const finished = { ...by, kind: "done", result: "It works", ...ended } as const;
const failed = { ...by, kind: "failed", reason: "the agent ended", ...ended } as const;
const removed = { ...by, bot: { ...by.bot, isRemoved: true }, kind: "interrupted", reason: "bot removed", wasBotRemoved: true, ...ended } as const;
const card = (changes: Partial<CardDetailsView> = {}): CardDetailsView => ({ project: 1, number: 1, title: "a", details: "", doneWhen: "", place: "doing", isFixed: false, priority: null, kind: null, bot: 1, createdBy: null, ideaOf: null, epic: null, version: 1, approval: null, ...changes });
const bot = (state: BotView["state"] = { kind: "ready" }): BotView => ({ id: 1, project: 1, name: "maple", agent: "claude", folder: "/fake", description: "", descriptionVersion: 1, descriptionChange: null, lookChange: null, lead: { version: 1, bot: null, removed: null }, leadChange: null, look: noLook, state, address: null, background: { kind: "notKnown" }, model: noModel, ...nothingSaid, oldTerminal: null });
const line = (id: number, changes: Partial<CardChangeView> = {}): CardChangeView => ({ source: "change", id, author: { kind: "bot", bot: 1 }, field: "comment", previous: null, value: "x", reason: null, createdAtMilliseconds: 1, ...changes });
const shown = (work: Parameters<typeof statusOf>[0]) => {
  const { text, time, said, notes } = statusOf(work, null, now);
  return [text, time, said, ...notes];
};
const plain = (text: string | null | undefined) => text?.replaceAll("\u00a0", " ") ?? null;
const step = (work: CardWork | null, changes: Partial<CardDetailsView> = {}) => stepOf(card(changes), work);
const approval = (author: "user" | "bot", ...fields: readonly CardChangeView["field"][]) => ({ author: author === "user" ? ({ kind: "user" } as const) : ({ kind: "bot", bot: 1 } as const), createdAtMilliseconds: 1, changedSince: fields.map((field, id) => line(id, { field })) });
const texts = (id: number | null, view: BotView | null, work: CardWork | null = null) => {
  const { text, note, canTurnOn } = obstacleOf({ bot: id }, view, work) ?? {};
  return [text, note, canTurnOn];
};

test("the line of a card in its column says each state, and nothing before a run or after the user closed a question", () => {
  const lines: readonly LineWork[] = [{ kind: "waitsForBot" }, { kind: "working", sinceMilliseconds: now - 12 * minute }, { kind: "answerWaits" }, { kind: "reminderWaits" }, { kind: "inBackground", oldestWork: "npm test" }, { kind: "inBackground", oldestWork: null }, { kind: "needsUser" }, { kind: "notConfirmed" }, { kind: "notFinished" }, { kind: "failed" }, { kind: "interrupted" }, { kind: "cancelledByCopy" }, { kind: "done", result: "It works" }];
  assert.deepEqual(lines.map((work) => lineText(work, now)?.text), ["Waits to begin", "Working · 12 min", "Your answer waits", "Waits for the result", "In the background · npm test", "In the background", "Needs you", "Not confirmed", "Not finished", "Failed", "Interrupted", "Cancelled", "Result: It works"]);
  assert.equal(lineText({ kind: "waiting", sinceMilliseconds: ended.endedAtMilliseconds, result: "the review of the study" }, now)?.text, "Waits for the review of the study · since 14:32");
  assert.deepEqual([lineText(null, now), lineText({ kind: "closedByMove" }, now)], [null, null]);
});

test("the section says who works, since when, what the bot wrote and what happens next", () => {
  assert.deepEqual(shown(working), ["maple is working", "12 min", null, "What changes on the card now doesn't reach maple in this run."]);
  assert.deepEqual(statusOf(waits, { kind: "inAnotherTurn" }, now).notes, ["The bot hasn't finished an earlier message.", "What changes on the card now doesn't reach maple in this run."]);
  assert.deepEqual(statusOf({ ...by, kind: "answerWaits" }, { kind: "botOff" }, now).notes, ["The bot is off."]);
  assert.deepEqual(shown({ ...by, kind: "reminderWaits" }), ["Waits for the result", null, null, "The app asks maple for it when the bot is free."]);
  assert.deepEqual(shown({ ...by, kind: "notConfirmed", message: "answer" }).at(-1), "maple may not have received your answer. Solve it in the Inbox.");
  assert.deepEqual(shown(asks), ["maple needs you", "since 14:32", "Red?"]);
  assert.deepEqual([shown(finished), shown({ ...finished, kind: "notFinished" }), shown(failed), shown(removed)], [["Done by maple", "14:32", "It works"], ["maple didn't finish", "14:32", "It works"], ["Failed", "14:32", "the agent ended"], ["Interrupted", "14:32", null]]);
  assert.deepEqual(shown({ ...by, kind: "waiting", result: "the review of the study", ...ended }), ["maple waits", "since 14:32", "the review of the study"]);
  assert.deepEqual([shown({ ...by, kind: "cancelledByCopy", ...ended }), shown({ ...by, kind: "closedByMove", text: "Red?", ...ended })], [["Cancelled by a restored copy", "14:32", null], ["You moved this card, so this run ended.", null, "Red?"]]);
  assert.deepEqual(shown({ ...removed, reason: "stopped by the user", wasBotRemoved: false, wasStoppedByUser: true }), ["Stopped by you", "14:32", null]);
  const background = statusOf({ ...by, kind: "inBackground", works, untilMilliseconds: now + 48 * minute }, null, now);
  assert.deepEqual([background.works, background.notes], [[{ name: "npm test", since: "Command · 2 min" }, { name: "Subagent", since: "1 min" }], ["maple answered without a result, and this work goes on. The app waits for it until 15:20, and then asks maple for the result."]]);
});

test("a run that ended without a result shows the last words of the bot, and says when they are cut, missing or can't be read", () => {
  const silent = { ...asks, text: null } as const;
  const words = { kind: "written", text: "The tests **passed**", atMilliseconds: now - minute, isCut: false } as const;
  const next = "The app already asked for the result, and it didn't come. Tell maple what to do.";
  const status = statusOf({ ...silent, lastWords: words }, null, now);
  assert.deepEqual([status.text, status.time, status.tone, status.beforeSaid, status.said, status.isFromBot, status.notes], ["maple ended without a result", "since 14:32", "needsYou", "Its last words, at 14:31:", "The tests **passed**", true, [next]]);
  assert.deepEqual(statusOf({ ...silent, lastWords: { ...words, isCut: true } }, null, now).notes, ["The start of what it said. The rest is in the conversation.", next]);
  assert.deepEqual(shown({ ...silent, lastWords: { kind: "nothing" } }), ["maple ended without a result", "since 14:32", null, "It wrote nothing before it ended.", next]);
  const unread = ["maple ended without a result", "since 14:32", null, "Its last words can't be read now.", next];
  assert.deepEqual([shown({ ...silent, lastWords: { kind: "notReadable" } }), shown(silent)], [unread, unread]);
  assert.deepEqual([statusOf(silent, null, now).beforeSaid, statusOf(asks, null, now).beforeSaid], [undefined, undefined]);
});

test("a run that waits for a reminder says when the bot comes back, and not while the team is paused", () => {
  const back = { comesBackAtMilliseconds: now + 20 * minute };
  const [stoppedLine, stopped] = [{ kind: "working", sinceMilliseconds: now, ...back }, { ...working, ...back }] as const;
  assert.deepEqual([stoppedLine, { kind: "afterFailedCheck", now: stoppedLine } as const].map((work) => plain(lineText(work, now)?.text)), ["Back at 14:52", "Back at 14:52"]);
  assert.match(String(plain(lineText({ ...stoppedLine, comesBackAtMilliseconds: now + 1440 * minute }, now)?.text)), /^Back [A-Z][a-z]{2} \d+, 14:32$/);
  assert.deepEqual(lineText(stoppedLine, now, true), { text: "Waits for its reminder", tone: "waits" });
  assert.equal(lineText(stoppedLine, now + 20 * minute)?.text, "Working · 20 min");
  assert.deepEqual(shown(stopped).map(plain), ["Back at 14:52", null, null, "maple ended its turn and set a reminder for this hour. The app waits for it before it asks for the result.", "What changes on the card now doesn't reach maple in this run."]);
  assert.equal(statusOf(stopped, null, now, true).notes[0], "The team is paused, so maple comes back after you resume it.");
  const background = { ...by, kind: "inBackground", works, untilMilliseconds: now + 48 * minute, ...back } as const;
  assert.deepEqual([statusOf(background, null, now).text, plain(statusOf(background, null, now).notes[1]), statusOf(background, null, now, true).notes.length], ["In the background", "maple also comes back at 14:52.", 1]);
});

test("the next step depends on the result, the column and the bot of the card", () => {
  assert.deepEqual([step(null), step(null, { place: "done" }), step(working), step(asks)], ["Start", null, null, null]);
  assert.deepEqual([step(failed), step(failed, { bot: 2 }), step(failed, { place: "done" }), step(finished, { place: "done" }), step(finished), step(finished, { place: "done", bot: 2 })], ["Try again", "Start", "Send back", "Send back", "Start", "Start"]);
});

test("a card without a bot that can receive it says so and what to do", () => {
  assert.deepEqual(texts(null, null), ["This card has no bot.", "Choose one to start it.", false]);
  assert.deepEqual(texts(1, null), ["The bot of this card was removed.", "Choose another one to start it.", false]);
  assert.deepEqual(texts(1, null, removed), ["maple was removed before it finished.", "Choose another bot to start it again.", false]);
  assert.deepEqual(texts(1, bot({ kind: "off", reason: null })), ["maple is off.", "Turn it on to start this card, or choose another bot.", true]);
  assert.deepEqual(texts(1, bot({ kind: "stuck", problem: { kind: "folderMissing" } })), ["maple has a problem.", "Its folder isn't there anymore, can't be reached, or became a link.", false]);
  assert.deepEqual([obstacleOf({ bot: 1 }, bot(), null), obstacleOf({ bot: 1 }, bot({ kind: "starting" }), null)], [null, null]);
});

test("before a start, the section says what it approves and that a fixed card moves", () => {
  const receives = "maple receives this card, and begins when it is free.";
  assert.deepEqual(startNotes(card(), "Start", "maple", null), { first: receives, warning: null, notes: ["Start also approves the texts below."] });
  assert.deepEqual(startNotes(card({ approval: approval("bot") }), "Start", "maple", null).notes.length, 1);
  assert.deepEqual(startNotes(card({ approval: approval("user"), isFixed: true }), "Start", "maple", null), { first: receives, warning: null, notes: ["This card is fixed. Start lets it move, because it goes to Doing."] });
  assert.deepEqual(startNotes(card({ approval: approval("user", "details", "details") }), "Start", "maple", null), { first: receives, warning: "The details changed after this card was approved. Read them below: Start approves them as they are now.", notes: [] });
  const again = (work: CardWork) => startNotes(card(), "Try again", "maple", work).first;
  assert.deepEqual([again({ ...finished, kind: "notFinished" }), again(failed)], ["Try again sends the card to maple with this text. A comment that you add before goes too.", "Try again sends the card to maple. A comment that you add before goes too."]);
  assert.equal(again({ ...finished, kind: "notFinished", result: null }), again(failed));
  assert.equal(again({ ...finished, kind: "waiting" }), again({ ...finished, kind: "notFinished" }));
  assert.equal(startNotes(card({ approval: approval("user", "title") }), "Try again", "maple", null).warning, "The title changed after this card was approved. Read it below: Try again approves it as it is now.");
  assert.equal(startNotes(card({ approval: approval("user", "title", "details", "done_when") }), "Send back", "maple", null).warning, 'The title, the details and the "done when" changed after this card was approved. Read them below: Send back approves them as they are now.');
});

test("an open run says why the bot can't change and what happens if the card is removed", () => {
  assert.deepEqual([null, finished, waits, working, asks].map(changeBotText), [null, null, "Cancel the run to change the bot.", "The bot can change when this run ends.", "The bot can change when this run ends."]);
  assert.deepEqual([null, finished, waits, working, asks].map(removalText), [null, null, "maple won't receive it.", "maple goes on working, and its result won't appear on the board.", "The question of maple is closed."]);
});

test("the history shows the text of the bot, a reason of the app, and nothing that the line already says", () => {
  const run = (value: string, author: CardChangeView["author"], reason: string) => reasonOf(line(1, { source: "run", field: "run", value, author, reason }));
  assert.deepEqual(run("done", { kind: "bot", bot: 1 }, "It works"), { isOfBot: true, text: "It works" });
  assert.deepEqual(run("failed", { kind: "app" }, "the agent ended"), { isOfBot: false, text: "the agent ended" });
  assert.deepEqual([run("cancelled", { kind: "user" }, "cancelled by the user"), run("not finished", { kind: "app" }, "ended without a result"), reasonOf(line(1))], [null, null, null]);
});

const done = <Answer>(answer: Answer): Sent<Answer> => ({ kind: "done", answer });
const place = { kind: "folder", folder: "/work/maple", identity: "7 /work/maple", touchesTeamData: false, isRepository: false, path: "/bin" } as const;
const noCheck: CheckAnswer = { check: null, place };
const withCheck = (changes: Partial<CheckView> = {}): CheckAnswer => ({ check: { id: 5, command: "npm test", folder: "/work/maple", allowsWorktree: false, createdAtMilliseconds: 1, state: "ready", ...changes }, place });

async function opened(work: CardWork | null, history: readonly CardChangeView[] = [line(4)]) {
  const sent: { readonly action: string; readonly body: Readonly<Record<string, unknown>> }[] = [];
  const server = { answer: { card: card(), history, work, nowMilliseconds: now } as CardAnswer, next: done({ card: null }) as Sent<{ readonly card: null }>, check: done(noCheck) as Sent<CheckAnswer>, change: done(noCheck) as Sent<CheckAnswer>, identifiers: 0 };
  const requests = {
    list: async () => ({ kind: "noAnswer" }),
    card: async () => done(server.answer),
    check: async () => server.check,
    changeCheck: async (_project: number, _number: number, action: string, body: Readonly<Record<string, unknown>>) => {
      sent.push({ action: `check/${action}`, body });
      return server.change;
    },
    act: async (_project: number, _number: number, action: string, body: Readonly<Record<string, unknown>>) => {
      sent.push({ action, body });
      return server.next;
    },
  } as unknown as BoardRequests;
  const model = createBoardModel(requests, () => `id${(server.identifiers += 1)}`, (value) => ({ value }));
  await model.show(1);
  await model.open(1);
  const arrives = (changes: Partial<CardAnswer>) => {
    server.answer = { ...server.answer, ...changes };
    return model.refresh();
  };
  return { model, sent, server, arrives, shown: () => model.opened.value ?? assert.fail("no card is open") };
}

test("a start sends what the user saw, once for two clicks, and again with the same identifier after no answer", async () => {
  const { model, sent, server } = await opened(null);
  server.next = { kind: "noAnswer" };
  await Promise.all([model.start("Start"), model.start("Start")]);
  await model.start("Start");
  server.next = done({ card: null });
  const body = { request: "id1", version: 1, lastLine: { source: "change", id: 4 }, check: null, missing: null };
  assert.deepEqual(sent, [{ action: "start", body }, { action: "start", body }]);
  await model.start("Try again");
  await model.start("Try again");
  assert.deepEqual(sent.map(({ body: { request } }) => request), ["id1", "id1", "id1", "id2"]);
});

test("nothing starts before the user read what changed, or while a text of the card isn't saved", async () => {
  const { model, sent, arrives } = await opened(null);
  await arrives({ history: [line(4), line(5, { author: { kind: "user" } }), line(6, { field: "place" }), line(7)] });
  assert.deepEqual(model.newComments().map(({ id }) => id), [7]);
  await model.start("Start");
  model.markCommentsRead();
  await arrives({ card: card({ details: "new", version: 2 }) });
  await model.start("Start");
  model.markRead();
  model.writeComment("one more");
  assert.equal(model.startHeldBy(), "Add or clear your comment first.");
  await model.start("Start");
  model.writeComment("");
  model.write("details", "mine");
  assert.equal(model.startHeldBy(), "Save or drop your changes before you start.");
  await model.start("Start");
  assert.deepEqual(sent, []);
  model.dropChanges();
  await model.start("Start");
  assert.deepEqual(sent.map(({ body: { version, lastLine } }) => [version, lastLine]), [[2, { source: "change", id: 7 }]]);
});

test("Send back sends what is missing, and keeps it after a refusal and when the card closes", async () => {
  const { model, sent, server, shown: view } = await opened(finished);
  model.sendBack(true);
  model.writeMissing(" ");
  await model.start("Send back");
  assert.equal(sent.length, 0);
  model.writeMissing("The footer");
  server.next = { kind: "refused", code: "card_too_long", message: "Too long." };
  await model.start("Send back");
  model.close();
  await model.open(1);
  assert.deepEqual([view().missing, view().isSendingBack, view().problem], ["The footer", true, "Too long."]);
  server.next = done({ card: null });
  await model.start("Send back");
  assert.deepEqual([sent.map(({ body: { missing } }) => missing), view().missing, view().isSendingBack], [["The footer", "The footer"], "", false]);
});

test("Cancel names the run, and says when the bot already has the card", async () => {
  const { model, sent, server, shown: view } = await opened(waits);
  server.next = { kind: "refused", code: "run_not_waiting", message: "x" };
  await model.cancelRun();
  assert.deepEqual([sent, view().problem], [[{ action: "cancel", body: { run: 3 } }], "maple already received this card."]);
});

test("a card that waits for others has only Cancel, and Start again after its wait ended", async () => {
  const wait = { run: 3, delivery: null, bot: by.bot } as const;
  const waitsForCards = { ...wait, kind: "waitsForCards", missing: [4], toConfirm: [], changedAfterStart: false } as const;
  const waitedCardRemoved = { ...wait, kind: "waitedCardRemoved", removed: [{ number: 4, title: "a" }], changedAfterStart: false } as const;
  const waitEnded = { ...wait, kind: "waitEnded", reason: "notStarted", ...ended } as const;
  const all: readonly CardWork[] = [waitsForCards, waitedCardRemoved, waitEnded];
  assert.deepEqual([all.map((work) => step(work)), all.map(workOfBot), all.map(canCancel)], [[null, null, "Start"], [null, null, null], [true, true, false]]);
  assert.deepEqual([all.map(changeBotText), all.map(removalText)], [[null, null, null], ["maple won't receive it.", "maple won't receive it.", null]]);
  assert.deepEqual([canCancel(waits), canCancel({ ...waits, canCancel: false }), canCancel(null)], [true, false, false]);
  for (const work of all) {
    const { model, sent } = await opened(work);
    await model.cancelRun();
    assert.deepEqual(sent, canCancel(work) ? [{ action: "cancel", body: { run: 3 } }] : []);
  }
});

const waited = (number: number, state: "missing" | "done" | "removed") => ({ number, title: "a", version: 1, startsIfRemoved: false, ...(state === "missing" ? { state, place: "todo" as const } : { state }) });

test("before a start, the section says which cards the bot waits for", () => {
  const later = (...list: readonly ReturnType<typeof waited>[]) => startsLaterText(list, "ONE", "maple", "Start");
  assert.deepEqual([later(), later(waited(4, "done")), later(waited(4, "done"), waited(5, "missing")), later(waited(4, "removed"), waited(5, "missing"))], [null, null, "This card waits for ONE-5. After Start, maple receives it when it is done.", "This card waits for 2 cards. After Start, maple receives it when all of them are done."]);
});

test("the question that removes a bot also lists the cards with a Check or a wait", async () => {
  const kinds = ["checkWaits", "oldCommandOpen", "checking", "afterFailedCheck", "checkFailed", "checkCut", "checkStopped", "checkDidNotRun", "waitsForCards", "waitedCardRemoved", "waitEnded", "donePassed"];
  const lines = kinds.map((kind, index) => ({ number: index + 1, title: "a", bot: 1, work: { kind } }));
  const cards = await openCardsOf(async () => ({ kind: "done", answer: { lines } as never }), { id: 1, project: 1 }, "ONE");
  assert.deepEqual(cards?.kind === "list" && [cards.first.length, cards.more], [5, 5]);
});

test("an answer goes to the question on the screen, and one for an earlier question or that can't be sent now stays", async () => {
  const { model, sent, server, arrives, shown: view } = await opened(asks);
  await model.answerRun();
  model.writeAnswer("White");
  assert.equal(view().answer.question, "3 5");
  await arrives({ work: { ...asks, hasNewerResult: true } });
  await model.answerRun();
  assert.equal(sent.length, 0);
  await arrives({ work: { ...asks, question: 6 } });
  assert.deepEqual(view().answer, { text: "White", question: "3 5" });
  server.next = { kind: "refused", code: "result_waits", message: "x" };
  await model.answerRun();
  assert.deepEqual([view().answer.text, view().problem], ["White", ""]);
  server.next = done({ card: null });
  await model.answerRun();
  assert.deepEqual([sent.at(-1), view().answer.text], [{ action: "answer", body: { request: "id1", run: 3, question: 6, text: "White" } }, ""]);
});

test("what the user answered in the conversation goes on with one identifier for each question, and the text of the field stays", async () => {
  const { model, sent, server, arrives, shown: view } = await opened({ ...asks, question: 71 });
  model.writeAnswer("White");
  server.next = { kind: "noAnswer" };
  await model.alreadyAnswered();
  assert.deepEqual([view().problem, view().answer.text], ["The server didn't answer. It is safe to try again.", "White"]);
  server.next = { kind: "refused", code: "question_closed", message: "x" };
  await model.alreadyAnswered();
  assert.deepEqual([view().problem, view().answer.text], ["", "White"]);
  assert.deepEqual(sent[0], { action: "answer", body: { request: "id1", run: 3, question: 71, text: alreadyAnsweredText } });
  assert.deepEqual(sent[1], sent[0]);
  await arrives({ work: { ...asks, question: 72 } });
  server.next = done({ card: null });
  await model.alreadyAnswered();
  assert.deepEqual([view().problem, view().answer.text], ["", "White"]);
  assert.deepEqual(sent[2], { action: "answer", body: { request: "id2", run: 3, question: 72, text: alreadyAnsweredText } });
  await arrives({ work: { ...asks, question: 73, hasNewerResult: true } });
  await model.alreadyAnswered();
  assert.equal(sent.length, 3);
});

const checkRun = { check: 5, command: "npm test", folder: "/work/ant", isWorktree: false, startedAtMilliseconds: 0, endedAtMilliseconds: 48_000, mayBeOpen: false, output: "1 test failed", ending: { kind: "exitCode", code: 1 } } as const;
const checkFailed = { ...by, kind: "checkFailed", failures: 4, mostFailures: 4, wasRunByUser: false, last: checkRun, result: "Done." } as const;
const afterFailedCheck = (state: Extract<CardWork, { readonly kind: "afterFailedCheck" }>["now"]): CardWork => ({ ...by, kind: "afterFailedCheck", failures: 1, mostFailures: 4, last: checkRun, now: state });

test("after a Check that failed the bot has the card again, and its question can be answered", () => {
  const asksAgain = afterFailedCheck({ kind: "needsUser", sinceMilliseconds: 1, question: 2, text: "Which test?", hasNewerResult: false });
  assert.equal(questionOf(asksAgain)?.key, `${by.run} 2`);
  assert.equal(workOfBot(asksAgain)?.kind, "needsUser");
  assert.equal(lineText({ kind: "afterFailedCheck", now: { kind: "needsUser" } }, 0)?.text, "Needs you");
  assert.equal(lineText({ kind: "afterFailedCheck", now: { kind: "waitsForBot" } }, 0)?.text, "Check failed, waits for the bot");
});

test("a card whose Check needs the user can be tried again, keeps its bot, and says so in its line", () => {
  assert.equal(workOfBot(checkFailed), null);
  assert.equal(stepOf({ place: "doing", bot: by.bot.id }, checkFailed), "Try again");
  assert.equal(changeBotText(checkFailed), "The bot can change when this run ends.");
  assert.equal(lineText({ kind: "checkFailed" }, 0)?.text, "Check failed");
});

test("a card whose Check passed shows its result, and its bot can change", () => {
  assert.equal(lineText({ kind: "donePassed", result: "The notes are ready." }, 0)?.text, "Result: The notes are ready.");
  assert.equal(changeBotText({ ...by, kind: "donePassed", endedAtMilliseconds: 1, check: checkRun, result: "Done." }), null);
});

test("what waits without needing the user is quiet, and what is done has its own look", () => {
  assert.deepEqual([lineText({ kind: "waitsForBot" }, 0)?.tone, lineText({ kind: "checkWaits" }, 0)?.tone], ["waits", "waits"]);
  assert.equal(statusOf(finished, null, now).tone, "done");
});

const said = (answer: CheckAnswer) => {
  const { text, review, command, place: where, change } = savedText(answer, "maple");
  return [text ?? review, command, where, change];
};
const next = (check: CheckAnswer, work: CardWork | null) => nextCommand(nextCheck({ kind: "read", ...check }), work, "maple")?.text ?? null;

test("a card whose bot is being removed starts nothing", () => {
  const removing = bot({ kind: "removing" });
  assert.deepEqual([null, finished, checkFailed].map((work) => obstacleOf({ bot: 1 }, removing, work)?.canTurnOn), [false, false, false]);
});

test("a start carries the Check that the user saw, and nothing starts while it isn't confirmed or can't be read", async () => {
  const { model, sent, server, arrives, shown: opens } = await opened(null);
  server.check = done(withCheck());
  await arrives({});
  server.next = { kind: "refused", code: "check_changed", message: "no" };
  await model.start("Start");
  assert.deepEqual([sent.at(-1)?.body["check"], opens().problem], [5, "The Check changed. Read it and start again."]);
  for (const check of [done(withCheck({ state: "notConfirmed" })), done(withCheck({ state: "folderChanged" })), { kind: "noAnswer" } as const]) {
    server.check = check;
    await arrives({});
    await model.start("Start");
    await model.runCheck();
  }
  assert.equal(sent.length, 1);
});

test("the Check runs again with the version of the card and the command on the screen, and stops by its run", async () => {
  const { model, sent, server, shown: opens } = await opened(checkFailed);
  await model.runCheck();
  assert.deepEqual(sent, []);
  server.check = done(withCheck({ id: 6 }));
  await model.refresh();
  await model.runCheck();
  server.next = { kind: "noAnswer" };
  await model.stopCheck(3);
  assert.deepEqual(sent, [{ action: "check/run", body: { version: 1, check: 6 } }, { action: "check/stop", body: { run: 3 } }]);
  assert.match(opens().problem, /doesn't know if the Check stopped/);
});

test("a save gives its refusal to the dialog, or to the card when the dialog was closed, and a removal says it on the card", async () => {
  const { model, sent, server, shown: opens } = await opened(null);
  const body = { command: "npm test", folderIdentity: place.identity, seen: null, isTeamDataConfirmed: false, allowsWorktree: false };
  server.change = { kind: "refused", code: "check_changed", message: "It changed." };
  const saving = model.saveCheck(body, () => true);
  assert.equal(await model.saveCheck(body, () => true), null);
  assert.deepEqual([await saving, opens().problem], [server.change, ""]);
  await model.saveCheck(body, () => false);
  assert.equal(opens().problem, "It changed.");
  server.change = done(noCheck);
  await model.saveCheck(body, () => false);
  assert.equal(opens().problem, "");
  server.change = { kind: "refused", code: "check_changed", message: "It changed." };
  sent.splice(1);
  await model.removeCheck(5);
  assert.deepEqual([sent, opens().problem], [[{ action: "check/save", body }, { action: "check/remove", body: { seen: 5 } }], "It changed."]);
});

test("the dialog of the Check goes on from what is on the card now, except when nobody knows if it was saved", () => {
  const refused = { kind: "refused", code: "check_changed", message: "It changed." } as const;
  const other = withCheck({ id: 6, command: "npm run all" });
  const moved: CheckAnswer = { check: null, place: { ...place, identity: "8 /work/maple", touchesTeamData: true } };
  assert.deepEqual(afterRefusal(refused, withCheck(), other, "npm run mine"), { problem: "It changed.", seen: other, nowOnCard: "npm run all", isOtherFolder: false });
  assert.deepEqual(afterRefusal(refused, withCheck(), noCheck, "npm run mine"), { problem: "The Check was removed from the card.", seen: noCheck, nowOnCard: null, isOtherFolder: false });
  assert.deepEqual(afterRefusal(refused, noCheck, moved, "npm run mine"), { problem: "It changed.", seen: moved, nowOnCard: null, isOtherFolder: true });
  assert.equal(afterRefusal(refused, withCheck(), other, "npm run all").nowOnCard, null);
  const unknown = afterRefusal({ kind: "noAnswer" }, withCheck(), other, "npm run mine");
  assert.deepEqual([unknown.seen.check?.id, unknown.nowOnCard], [5, null]);
  assert.match(unknown.problem, /doesn't know if the Check was saved/);
});

test("the section Check always shows the command, and says why it can't run", () => {
  const check = withCheck().check;
  assert.deepEqual(said(noCheck), ["A command that runs when maple says that the card is done, to prove it.", null, null, "Add a Check…"]);
  assert.deepEqual(said(withCheck()), [null, "npm test", "In /work/maple, the folder of maple. Work in a worktree isn't checked.", "Change…"]);
  assert.deepEqual(said({ check, place: { kind: "noBot" } }), ["Choose a bot first. The Check runs in the folder of the bot.", "npm test", "Saved for /work/maple.", null]);
  assert.deepEqual(said({ check, place: { kind: "folderNotFound" } }), ["The folder of maple isn't there, so a Check can't run.", "npm test", "Saved for /work/maple.", null]);
  assert.match(String(said(withCheck({ state: "notConfirmed" }))[0]), /^Not confirmed: the team came back/);
  assert.match(String(said(withCheck({ state: "folderChanged" }))[0]), /^Not confirmed: the folder of maple isn't the one that you saw/);
});

test("the command that runs next is shown, unless it is the one that just failed", () => {
  assert.deepEqual([next(withCheck(), null), next(withCheck(), finished)], Array(2).fill("When maple says that it is done, this command runs:"));
  assert.deepEqual([next(withCheck(), checkFailed), next(withCheck({ id: 6 }), checkFailed), next(noCheck, checkFailed)], [null, "Run the Check again uses the command that is saved now:", null]);
  assert.equal(next(withCheck({ state: "notConfirmed" }), null), null);
});

test("a Check says how it ended, what the bot received, and what may still be open", () => {
  const failure = checkText({ ...checkFailed, last: { ...checkRun, mayBeOpen: true } }, now);
  assert.deepEqual([failure?.notes, failure?.isOutputOpen], [["The last time, the command ended with 1, after 48 s. maple received the first 3 failures."], true]);
  assert.match(String(failure?.warning), /can't say that everything/);
  assert.deepEqual(checkText({ ...checkFailed, wasRunByUser: true, last: { ...checkRun, ending: { kind: "timeLimit" } } }, now)?.notes, ["The command was stopped at the limit of 10 minutes.", "You ran it again, so this failure didn't go to maple."]);
  const checking = { ...by, kind: "checking", check: { ...checkRun, startedAtMilliseconds: now - 2 * minute }, limitMilliseconds: 10 * minute, result: "Done." } as const;
  assert.deepEqual([checkText(checking, now)?.title, checkText(checking, now)?.time, step(checking), isRunGoingOn(checking), isRunGoingOn(checkFailed)], ["Checking", "2 min of at most 10", null, true, false]);
  assert.equal(statusOfCard(afterFailedCheck({ kind: "waitsForBot", canCancel: false }), null, now)?.text, "Check failed, waits for the bot");
  assert.match(String(startNotes(card(), "Try again", "maple", checkFailed).first), /^Try again sends the card and this output to maple\./);
  const passed = { ...by, kind: "donePassed", endedAtMilliseconds: 1, check: checkRun, result: "Done." } as const;
  assert.deepEqual([step(passed, { place: "done" }), step(passed), step({ ...by, kind: "doneWithoutCheck", endedAtMilliseconds: 1, result: "Done." }, { place: "done" })], ["Send back", "Start", "Send back"]);
});

test("a question and a result are texts of the bot, and what the app says for a bot that wrote nothing isn't", () => {
  const withResult = { ...by, kind: "done", result: "It is **red**", endedAtMilliseconds: now } as const;
  assert.deepEqual([asks, { ...asks, text: null }, withResult].map((work) => statusOf(work, null, now)?.isFromBot), [true, false, true]);
  assert.deepEqual([textsOfBot(asks), textsOfBot({ ...asks, text: null }), new Set(textsOfBot(withResult as CardWork)), textsOfBot(null)], [["Red?"], [], new Set(["It is **red**"]), []]);
});

test("a change of the list carries the version of this card, a confirmation the one of the other, and a refused text stays in the field", async () => {
  const { model, sent, server, shown: opens } = await opened(null);
  model.writeWait("ONE-4");
  server.next = { kind: "refused", code: "wait_circle", message: "x" };
  await model.addWait(4, "ONE-4");
  assert.deepEqual([opens().wait.text, opens().wait.problem, opens().problem], ["ONE-4", "ONE-4 already waits for this card, directly or through others. Neither would start.", ""]);
  server.next = { kind: "noAnswer" };
  await model.addWait(4, "ONE-4");
  assert.match(opens().wait.problem, /doesn't know if it was saved/);
  model.writeWait("ONE-4 ");
  assert.equal(opens().wait.problem, "");
  server.next = done({ card: null });
  await model.addWait(4, "ONE-4");
  assert.deepEqual(opens().wait, { text: "", problem: "" });
  await model.removeWait(4);
  server.next = { kind: "stale", card: card() };
  await model.confirmDone({ number: 4, version: 8 });
  assert.deepEqual(sent.slice(2), [{ action: "waits/add", body: { version: 1, card: 4 } }, { action: "waits/remove", body: { version: 1, card: 4 } }, { action: "confirm-done", body: { version: 8 } }]);
  assert.match(opens().problem, /^The other card changed/);
});

test("a wait that the bot asked for says since when, and one of the user doesn't", () => {
  const work = { kind: "waitsForCards", missing: [2], toConfirm: [] } as const;
  const since = new Date(2026, 0, 5, 3, 14).getTime();
  assert.equal(waitLineText({ ...work, sinceMilliseconds: since }, "ONE", since + 60_000)?.text, "Waits for ONE-2 · since 03:14");
  assert.equal(waitLineText(work, "ONE", since)?.text, "Waits for ONE-2");
  const timeOf = (more: { readonly sinceMilliseconds?: number }) => waitText({ work: { ...work, ...more, run: 2, delivery: null, bot: { id: 1, name: "maple", isRemoved: false }, changedAfterStart: false }, waitsFor: [], nowMilliseconds: since + 60_000 }, "ONE")?.time;
  assert.deepEqual([timeOf({ sinceMilliseconds: since }), timeOf({})], ["since 03:14", null]);
  assert.match(endedWaitText("waitNotSaved", "maple"), /^maple stopped to wait for another card, and that wait couldn't begin\./);
});
