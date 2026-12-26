import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { everything } from "../contract/board-filter.ts";
import type { BoardListAnswer, CardAnswer, CardChangeView, CardDetailsView, CardLineView, FilteredDoneAnswer } from "../contract/board.ts";
import { createBoardModel, type Opened } from "../web/board/model.ts";
import { boardRequests, type BoardRequests, type Sent } from "../web/board/requests.ts";
import { changeText, lastCommentOf } from "../web/board/text.ts";

const card = (number: number, changes: Partial<CardDetailsView> = {}): CardDetailsView => ({ project: 1, number, title: `card ${number}`, details: "", doneWhen: "", place: "backlog", isFixed: false, priority: null, kind: null, bot: null, createdBy: null, ideaOf: null, epic: null, version: 1, approval: null, ...changes });
const lines: BoardListAnswer = { nowMilliseconds: 1, epics: [], lines: [], doneCount: 0, managers: [] };
const done = <Answer>(answer: Answer): Sent<Answer> => ({ kind: "done", answer });
const botName = () => "ant";
const answer = (status: number, body: object | null) => boardRequests(async () => new Response(body && JSON.stringify(body), { status })).act(1, 1, "move", {});
const settle = () => new Promise((resolve) => setImmediate(resolve));

type Call = { readonly name: keyof BoardRequests; readonly given: readonly unknown[]; readonly answer: (sent: Sent<unknown>) => Promise<unknown> };

function board() {
  const calls: Call[] = [];
  const requests = Object.fromEntries(
    (["list", "foundInDone", "card", "labels", "create", "act", "comment"] as const).map((name) => [
      name,
      (...given: unknown[]) =>
        new Promise((resolve) => {
          calls.push({ name, given, answer: (sent) => (resolve(sent), settle()) });
        }),
    ]),
  ) as unknown as { -readonly [Name in keyof BoardRequests]: BoardRequests[Name] };
  requests.check = async () => done({ check: null, place: { kind: "noBot" } });
  let identifiers = 0;
  const timers = new Map<() => void, number>();
  const after = (milliseconds: number, work: () => void) => {
    timers.set(work, milliseconds);
    return () => void timers.delete(work);
  };
  const model = createBoardModel(requests, () => `id${(identifiers += 1)}`, (value) => ({ value }), after);
  const later = (milliseconds: number) => {
    for (const [work, wait] of timers) if (wait === milliseconds) work();
    return settle();
  };
  const last = (name: keyof BoardRequests) => calls.findLast((call) => call.name === name) ?? assert.fail(`no ${name}`);
  const sent = (name: keyof BoardRequests) => calls.filter((call) => call.name === name).map(({ given }) => given);
  const open = async (number: number, changes: Partial<CardDetailsView> = {}) => {
    void model.open(number);
    await last("card").answer(done<CardAnswer>({ card: card(number, changes), history: [], work: null, waitsFor: [], startedWaitingForIt: 0, nowMilliseconds: 1 }));
  };
  const arrives = async (changes: Partial<CardDetailsView>, number = 1) => {
    void model.refresh();
    await last("card").answer(done<CardAnswer>({ card: card(number, changes), history: [], work: null, waitsFor: [], startedWaitingForIt: 0, nowMilliseconds: 1 }));
  };
  const shown = () => model.opened.value ?? assert.fail("no card is open");
  return { model, calls, last, sent, open, arrives, shown, timers, later };
}

async function opened() {
  const world = board();
  void world.model.show(1);
  await world.last("list").answer(done(lines));
  await world.open(1);
  return world;
}

test("a change that arrives keeps what was written, and the fields that weren't touched follow it", async () => {
  const { model, arrives, shown, last, sent } = await opened();
  model.write("details", "mine");
  await arrives({ title: "theirs", details: "other", version: 2 });
  assert.deepEqual([shown().draft.values.title, shown().draft.values.details, shown().draft.changedUnder], ["theirs", "mine", ["details"]]);
  void model.save();
  assert.deepEqual(sent("act").at(-1), [1, 1, "edit", { version: 1, details: "mine" }]);
  await last("act").answer({ kind: "stale", card: card(1, { title: "theirs", details: "other", version: 2 }) });
  assert.match(shown().problem, /Nothing was saved/);
  assert.equal(sent("act").length, 1);
  await last("card").answer(done<CardAnswer>({ card: card(1, { title: "theirs", details: "other", version: 2 }), history: [], work: null, waitsFor: [], startedWaitingForIt: 0, nowMilliseconds: 1 }));
  void model.save();
  assert.deepEqual(sent("act").at(-1), [1, 1, "edit", { version: 2, details: "mine" }]);
});

const comment = (id: number, isOfUser: boolean): CardChangeView => ({ source: "change", id, author: isOfUser ? { kind: "user" } : { kind: "bot", bot: 1 }, field: "comment", previous: null, value: "x", reason: null, createdAtMilliseconds: 1 });
const readAs = (version: number, history: readonly CardChangeView[] = [], number = 1) => done<CardAnswer>({ card: card(number, { version }), history, work: null, waitsFor: [], startedWaitingForIt: 0, nowMilliseconds: 1 });

async function commented() {
  const world = await opened();
  world.model.writeComment("the last detail");
  void world.model.comment();
  assert.equal(world.shown().isSending, true);
  await world.last("comment").answer(done(null));
  return world;
}

test("after a comment, Start waits until the card is read again, and goes with its last line", async () => {
  const { model, shown, last, sent, timers } = await commented();
  assert.deepEqual([shown().isSending, shown().comment], [true, ""]);
  void model.start("Start");
  void model.act("move", { place: "doing", before: null });
  assert.equal(sent("act").length, 0);
  // The list has no part in this wait.
  await last("card").answer(readAs(2, [comment(7, true)]));
  assert.deepEqual([shown().isSending, timers.size, sent("act").length], [false, 0, 0]);
  void model.start("Start");
  void model.start("Start");
  assert.deepEqual(sent("act"), [[1, 1, "start", { request: "id2", version: 2, lastLine: { source: "change", id: 7 }, check: null, missing: null }]]);
});

test("a comment of somebody else that arrives in this reading still holds Start", async () => {
  const { model, last, sent, shown } = await commented();
  await last("card").answer(readAs(2, [comment(7, true), comment(8, false)]));
  void model.start("Start");
  assert.deepEqual([shown().isSending, model.newComments().length, sent("act").length], [false, 1, 0]);
});

test("the wait ends with a reading that fails, and after 5 s with one that has no answer", async () => {
  const failed = await commented();
  await failed.last("card").answer({ kind: "noAnswer" });
  assert.deepEqual([failed.shown().isSending, failed.shown().readProblem], [false, "The card can't be read now."]);
  const silent = await commented();
  await silent.later(5000);
  assert.equal(silent.shown().isSending, false);
});

test("a newer reading replaces the one of the wait, which ends with it", async () => {
  const { model, last, shown } = await commented();
  const first = last("card");
  void model.refresh();
  await first.answer(readAs(2));
  assert.equal(shown().isSending, true);
  await last("card").answer(readAs(3));
  assert.deepEqual([shown().isSending, shown().card.version], [false, 3]);
});

test("another card opened during the wait has its buttons, and the first one has them when it comes back", async () => {
  const { last, open, shown, model } = await commented();
  const first = last("card");
  await open(2);
  assert.equal(shown().isSending, false);
  await first.answer(readAs(2));
  await open(1, { version: 2 });
  assert.equal(shown().isSending, false);
  // A card that closed before the server accepted has nothing to wait for.
  model.writeComment("one more");
  void model.comment();
  await open(2);
  await last("comment").answer(done(null));
  await open(1, { version: 3 });
  assert.deepEqual([shown().isSending, shown().comment], [false, ""]);
});

test("a change that the server didn't accept gives the buttons back at once", async () => {
  const { model, last, shown } = await opened();
  for (const refusal of [{ kind: "noAnswer" }, { kind: "refused", code: "x", message: "no" }, { kind: "stale", card: card(1, { version: 2 }) }] as const) {
    void model.act("fix", { isFixed: true });
    await last("act").answer(refusal);
    assert.equal(shown().isSending, false, refusal.kind);
  }
});

test("the text of the card can be taken instead of what was written", async () => {
  const { model, arrives, shown } = await opened();
  model.write("title", "mine");
  await arrives({ title: "theirs", version: 2 });
  model.useTheirs("title");
  assert.deepEqual([shown().draft.values.title, shown().draft.version, model.hasChanges()], ["theirs", 2, false]);
});

test("a text that changed with the card open isn't approved before it is read", async () => {
  const { model, arrives, sent } = await opened();
  await arrives({ doneWhen: "new", version: 2 });
  assert.equal(model.needsReading(), true);
  void model.decide("approve");
  assert.equal(sent("act").length, 0);
  model.markRead();
  void model.decide("approve");
  assert.deepEqual([model.needsReading(), sent("act")], [false, [[1, 1, "approve", { version: 2 }]]]);
});

test("a late answer never shows on another card or project, and a late save goes to its own card", async () => {
  const { model, shown, last, open } = await opened();
  void model.open(2);
  const late = last("card");
  await open(3);
  await late.answer(done<CardAnswer>({ card: card(2), history: [], work: null, waitsFor: [], startedWaitingForIt: 0, nowMilliseconds: 1 }));
  assert.equal(shown().number, 3);
  model.write("title", "for three");
  void model.save();
  const saving = last("act");
  await open(4);
  await saving.answer({ kind: "refused", code: "text_refused", message: "no" });
  assert.deepEqual([shown().number, shown().problem, shown().draft.values.title, shown().isSending], [4, "", "card 4", false]);
  await open(3);
  assert.deepEqual([shown().problem, shown().draft.values.title], ["no", "for three"]);
  void model.refresh();
  const [oldList, oldCard] = [last("list"), last("card")];
  void model.show(2);
  await oldList.answer(done({ ...lines, doneCount: 9 }));
  await oldCard.answer(done<CardAnswer>({ card: card(3), history: [], work: null, waitsFor: [], startedWaitingForIt: 0, nowMilliseconds: 1 }));
  assert.deepEqual([model.opened.value, model.list.value], [null, null]);
});

test("a card and a comment are sent once, with the same identifier if nothing changed", async () => {
  const { model, sent, last } = await opened();
  model.newCard.value = { ...model.newCard.value, title: "new" };
  void model.create();
  void model.create();
  assert.equal(sent("create").length, 1);
  await last("create").answer({ kind: "noAnswer" });
  await last("list").answer(done(lines));
  assert.match(model.newProblem.value, /doesn't know if it was saved/);
  assert.deepEqual([sent("create").length, model.newCard.value.title], [1, "new"]);
  void model.create();
  model.writeComment("hello");
  void model.comment();
  void model.comment();
  assert.deepEqual([sent("create").map((given) => (given[1] as { id: string }).id), sent("comment")], [["id1", "id1"], [[1, 1, { id: "id2", text: "hello" }]]]);
});

test("a card that left the board keeps what was written on the screen", async () => {
  const { model, shown, last } = await opened();
  model.write("details", "mine");
  void model.refresh();
  await last("card").answer({ kind: "refused", code: "card_not_found", message: "gone" });
  assert.deepEqual([shown().isGone, shown().draft.values.details], [true, "mine"]);
});

test("an answer of the server is read by its kind", async () => {
  assert.deepEqual(await answer(200, { card: null }), { kind: "done", answer: { card: null } });
  assert.deepEqual(await answer(409, { error: { code: "stale", message: "m" }, card: card(1) }), { kind: "stale", card: card(1) });
  assert.deepEqual(await answer(403, { error: { code: "only_user", message: "m" } }), { kind: "refused", code: "only_user", message: "m" });
  assert.deepEqual(await boardRequests(async () => Promise.reject(new Error("off"))).list(1, 20), { kind: "noAnswer" });
});

test("the history says who did what, with the names of the bots", () => {
  const change = { source: "change", id: 1, reason: null, createdAtMilliseconds: 0 } as const;
  assert.equal(changeText({ ...change, author: { kind: "bot", bot: 1 }, field: "approval", previous: null, value: "yes" }, botName), "ant approved it");
  assert.equal(changeText({ ...change, author: { kind: "app" }, field: "bot", previous: "1", value: null }, botName), "The app changed the bot from ant to nobody");
  assert.equal(changeText({ ...change, author: { kind: "user" }, field: "place", previous: "todo", value: "done" }, botName), "You moved it from To do to Done");
});

test("the last comment is the newest one, also when something else changed after it", () => {
  const history = (["comment", "comment", "place"] as const).map((field, id) => ({ source: "change", reason: null, createdAtMilliseconds: 0, author: { kind: "user" }, previous: null, value: null, id, field }) as const);
  assert.equal(lastCommentOf(history)?.id, 1);
  assert.equal(lastCommentOf(history.slice(2)), null);
});

test("no screen of the page turns a text into HTML", () => {
  const folder = fileURLToPath(new URL("../web/", import.meta.url));
  const files = readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((file) => /\.(?:vue|ts)$/.test(file));
  assert.ok(files.includes("board/CardDetails.vue"));
  assert.deepEqual(files.filter((file) => /v-html|innerHTML|insertAdjacentHTML|outerHTML/.test(readFileSync(`${folder}${file}`, "utf8"))), []);
});

test("a removed card closes, and one that wasn't removed stays", async () => {
  const { model, last, shown } = await opened();
  void model.act("remove");
  await last("act").answer({ kind: "refused", code: "x", message: "no" });
  await last("card").answer(done<CardAnswer>({ card: card(1), history: [], work: null, waitsFor: [], startedWaitingForIt: 0, nowMilliseconds: 1 }));
  assert.equal(shown().problem, "no");
  void model.act("remove");
  await last("act").answer(done({ card: null }));
  assert.equal(model.opened.value, null);
});

test("a new card that was being written stays with its project", async () => {
  const { model } = await opened();
  model.newCard.value = { ...model.newCard.value, title: "for one" };
  void model.show(2);
  assert.equal(model.newCard.value.title, "");
  void model.show(1);
  assert.equal(model.newCard.value.title, "for one");
});

test("a save of the title doesn't count the new details as read", async () => {
  const { model, arrives, last } = await opened();
  await arrives({ details: "a bot's", version: 2 });
  model.write("title", "mine");
  void model.save();
  await last("act").answer(done({ card: card(1, { title: "mine", details: "a bot's", version: 3 }) }));
  assert.equal(model.needsReading(), true);
});

test("a text written and not saved blocks the approval, and can be dropped", async () => {
  const { model, sent, shown } = await opened();
  model.write("details", "mine");
  void model.decide("approve");
  assert.deepEqual([sent("act").length, model.hasUnsavedText()], [0, true]);
  model.dropChanges();
  void model.decide("approve");
  assert.deepEqual([shown().draft.values.details, sent("act")], ["", [[1, 1, "approve", { version: 1 }]]]);
});

test("that nobody knows if it was saved stays, and the failure to read goes when the card is read", async () => {
  const { model, last, shown, arrives } = await opened();
  model.writeComment("hello");
  void model.comment();
  await last("comment").answer({ kind: "noAnswer" });
  await last("card").answer({ kind: "noAnswer" });
  assert.equal(shown().commentStep, "lost");
  assert.match(shown().readProblem, /can't be read/);
  await arrives({});
  assert.deepEqual([shown().commentStep, shown().readProblem], ["lost", ""]);
});

test("the reason stays until the approval is done, also with the card closed", async () => {
  const { model, last, shown, open } = await opened();
  model.writeReason("it is clear");
  void model.decide("approve");
  await last("act").answer({ kind: "noAnswer" });
  await open(2);
  await open(1);
  assert.equal(shown().reason, "it is clear");
  void model.decide("approve");
  await last("act").answer(done({ card: card(1, { version: 2 }) }));
  assert.equal(shown().reason, "");
});

test("each project has its own identifier for the card being created", async () => {
  const { model, last, sent } = await opened();
  const create = async (project: number) => {
    void model.show(project);
    model.newCard.value = { ...model.newCard.value, title: "same" };
    void model.create();
    await last("create").answer({ kind: "noAnswer" });
  };
  await create(1);
  await create(2);
  await create(1);
  assert.deepEqual(sent("create").map((given) => (given[1] as { id: string }).id), ["id1", "id2", "id1"]);
});

test("going back to the old text during a conflict is still something written", async () => {
  const { model, arrives, shown, sent } = await opened();
  model.write("details", "mine");
  await arrives({ details: "a bot's", version: 2 });
  model.write("details", "");
  model.markRead();
  void model.decide("approve");
  assert.deepEqual([model.hasChanges(), model.hasUnsavedText(), sent("act").length], [true, true, 0]);
  await arrives({ details: "a bot's", title: "new", version: 3 });
  assert.equal(shown().draft.values.details, "");
  void model.save();
  assert.deepEqual(sent("act").at(-1), [1, 1, "edit", { version: 1, details: "" }]);
});

test("a text of the card typed by hand during a conflict is not something written", async () => {
  const { model, arrives } = await opened();
  model.write("details", "mine");
  await arrives({ details: "a bot's", version: 2 });
  model.write("details", "a bot's");
  assert.equal(model.hasUnsavedText(), false);
});

test("a save doesn't count as read what changed before it", async () => {
  const { model, arrives, last } = await opened();
  await arrives({ details: "a bot's", version: 2 });
  model.write("priority", "high");
  void model.save();
  const saved = card(1, { details: "a bot's", priority: "high", version: 3 });
  await last("act").answer(done({ card: saved }));
  await last("card").answer(done<CardAnswer>({ card: saved, history: [], work: null, waitsFor: [], startedWaitingForIt: 0, nowMilliseconds: 1 }));
  assert.equal(model.needsReading(), true);
});

test("a comment sent again after no answer goes with the same identifier", async () => {
  const { model, sent, last } = await opened();
  model.writeComment("hello");
  void model.comment();
  await last("comment").answer({ kind: "noAnswer" });
  await last("card").answer(done<CardAnswer>({ card: card(1), history: [], work: null, waitsFor: [], startedWaitingForIt: 0, nowMilliseconds: 1 }));
  void model.comment();
  assert.deepEqual(sent("comment").map((given) => (given[2] as { id: string }).id), ["id1", "id1"]);
});

const noted = (shown: Opened) => [shown.comment, shown.commentStep, shown.isSending, shown.problem];

async function unanswered() {
  const world = await opened();
  world.model.writeComment("hello");
  void world.model.comment();
  await world.later(1000);
  assert.deepEqual(noted(world.shown()), ["hello", "saving", true, ""]);
  await world.later(10_000);
  assert.deepEqual(noted(world.shown()), ["hello", "lost", false, ""]);
  return world;
}

test("a comment without an answer frees the card after 10 s, and the late answer of the first try ends the second", async () => {
  const { model, calls, sent, shown } = await unanswered();
  void model.comment();
  assert.deepEqual(noted(shown()), ["hello", "saving", true, ""]);
  const [first, second] = calls.filter(({ name }) => name === "comment");
  assert.deepEqual(sent("comment").map((given) => (given[2] as { id: string }).id), ["id1", "id1"]);
  await first?.answer(done(null));
  assert.deepEqual([shown().comment, shown().commentStep], ["", "none"]);
  model.writeComment("another");
  await second?.answer({ kind: "noAnswer" });
  assert.deepEqual([shown().comment, shown().commentStep], ["another", "none"]);
});

test("the late answer of a comment that was changed keeps the new text, and the buttons of another action", async () => {
  const { model, last, shown } = await unanswered();
  const first = last("comment");
  model.writeComment("hello again");
  assert.equal(shown().commentStep, "none");
  void model.act("fix", { isFixed: true });
  await first.answer(done(null));
  assert.deepEqual(noted(shown()), ["hello again", "none", true, ""]);
});

test("an older read of the open card is ignored", async () => {
  const { arrives, shown } = await opened();
  await arrives({ title: "newer", version: 3 });
  await arrives({ title: "older", version: 2 });
  assert.equal(shown().card.title, "newer");
});

test("who opens a card waits for its newest read, also when the board is read again meanwhile", async () => {
  const { model, last } = await opened();
  let hasEnded = false;
  void model.follow(1, 2).then(() => (hasEnded = true));
  const first = last("card");
  void model.refresh();
  await first.answer(done<CardAnswer>({ card: card(2), history: [], work: null, waitsFor: [], startedWaitingForIt: 0, nowMilliseconds: 1 }));
  assert.equal(hasEnded, false);
  await last("card").answer(done<CardAnswer>({ card: card(2), history: [], work: null, waitsFor: [], startedWaitingForIt: 0, nowMilliseconds: 1 }));
  assert.deepEqual([hasEnded, model.opened.value?.number], [true, 2]);
});

test("what was written on card 1 of a project doesn't show on card 1 of another", async () => {
  const { model, open, shown } = await opened();
  model.write("title", "for project one");
  void model.show(2);
  await open(1, { project: 2 });
  assert.equal(shown().draft.values.title, "card 1");
});

const label = (title: string) => done({ labels: [{ key: "A-1", project: 1, number: 1, title, place: "todo" }] });
const line = { project: 1, number: 1, title: "card 1", place: "backlog", isFixed: false, priority: null, kind: null, bot: null, createdBy: null, ideaOf: null, epic: null, version: 4, approval: null } as const;

test("a card moves once at a time, with the version of its line, and a refusal is shown", async () => {
  const { model, last, sent } = board();
  void model.show(1);
  await last("list").answer(done({ ...lines, lines: [line] }));
  void model.move(1, { place: "todo", before: null });
  void model.move(1, { place: "doing", before: null });
  assert.deepEqual(sent("act"), [[1, 1, "move", { version: 4, place: "todo", before: null }]]);
  await last("act").answer({ kind: "noAnswer" });
  await last("list").answer(done(lines));
  assert.match(model.moveProblem.value, /doesn't know if it was saved/);
  void model.show(2);
  assert.equal(model.moveProblem.value, "");
});

test("an older read of the labels is ignored", async () => {
  const { model, last } = board();
  void model.readLabels(["A-1"]);
  const old = last("labels");
  void model.readLabels(["A-1"]);
  await last("labels").answer(label("new"));
  await old.answer(label("old"));
  assert.equal(model.labels.value.get("A-1")?.title, "new");
});

test("a label of another project opens the card there", async () => {
  const { model, last, open } = await opened();
  await open(1);
  void model.follow(2, 5);
  assert.equal(model.project.value, 2);
  await last("card").answer(done<CardAnswer>({ card: card(5, { project: 2 }), history: [], work: null, waitsFor: [], startedWaitingForIt: 0, nowMilliseconds: 1 }));
  assert.equal(model.opened.value?.number, 5);
});

async function listed() {
  const world = board();
  void world.model.show(1);
  await world.last("list").answer(done({ ...lines, lines: [line] }));
  return world;
}

test("after a move the list is read again, and only then another card moves", async () => {
  const { model, last, sent } = await listed();
  void model.move(1, { place: "todo", before: null });
  await last("act").answer(done({ card: null }));
  assert.equal(sent("list").length, 2);
  void model.move(1, { place: "doing", before: null });
  assert.equal(sent("act").length, 1);
  await last("list").answer(done({ ...lines, lines: [line] }));
  void model.move(1, { place: "doing", before: null });
  assert.equal(sent("act").length, 2);
});

test("a move answered after the project changed shows nothing there", async () => {
  const { model, last, sent } = await listed();
  void model.move(1, { place: "todo", before: null });
  void model.show(2);
  await last("act").answer({ kind: "noAnswer" });
  assert.deepEqual([model.moveProblem.value, sent("list").length], ["", 2]);
});

test("the labels leave with the keys, and stay when they can't be read", async () => {
  const { model, last } = await listed();
  void model.readLabels(["A-1"]);
  await last("labels").answer(label("one"));
  void model.readLabels(["A-1"]);
  await last("labels").answer({ kind: "noAnswer" });
  assert.equal(model.labels.value.size, 1);
  void model.readLabels([]);
  assert.equal(model.labels.value.size, 0);
});

test("the text of a card stays while another project is shown, and an answer for the other project changes nothing", async () => {
  const { model, last, sent, shown, calls } = await opened();
  model.writeComment("not sent");
  void model.show(2);
  assert.equal(model.opened.value, null);
  await last("list").answer(done(lines));
  assert.equal(sent("card").length, 1);
  void model.follow(1, 1);
  const ofFirst = last("card");
  assert.deepEqual(ofFirst.given, [1, 1]);
  void model.show(2);
  await ofFirst.answer(done<CardAnswer>({ card: card(1), history: [], work: null, waitsFor: [], startedWaitingForIt: 0, nowMilliseconds: 1 }));
  await calls.filter(({ name }) => name === "list").at(-2)?.answer(done({ ...lines, doneCount: 9 }));
  assert.deepEqual([model.opened.value, model.list.value], [null, null]);
  void model.follow(1, 1);
  await last("card").answer(done<CardAnswer>({ card: card(1), history: [], work: null, waitsFor: [], startedWaitingForIt: 0, nowMilliseconds: 1 }));
  assert.deepEqual([shown().number, shown().comment], [1, "not sent"]);
  model.close();
  void model.show(2);
  void model.show(1);
  assert.equal(model.opened.value, null);
  assert.deepEqual(last("list").given[0], 1);
  assert.equal(sent("card").length, 3);
});

test("a card opened by its label takes the place of the one before", async () => {
  const { model, last, sent, shown } = await opened();
  void model.follow(2, 5);
  await last("card").answer(done<CardAnswer>({ card: card(5, { project: 2 }), history: [], work: null, waitsFor: [], startedWaitingForIt: 0, nowMilliseconds: 1 }));
  assert.equal(shown().number, 5);
  void model.follow(1, 3);
  await last("card").answer(done<CardAnswer>({ card: card(3), history: [], work: null, waitsFor: [], startedWaitingForIt: 0, nowMilliseconds: 1 }));
  assert.deepEqual([shown().number, sent("card")], [3, [[1, 1], [2, 5], [1, 3]]]);
});

test("another card of the same project comes with the present list", async () => {
  const { model, last, sent } = await opened();
  model.close();
  const before = sent("list").length;
  void model.follow(1, 3);
  assert.equal(sent("list").length, before + 1);
  await last("list").answer(done({ ...lines, doneCount: 9 }));
  assert.equal(model.list.value?.doneCount, 9);
});

test("a new card whose epic was removed keeps its texts, loses the epic and says what to do", async () => {
  const { model, last, sent } = await opened();
  const refuse = async (epics: BoardListAnswer["epics"]) => {
    model.newCard.value = { ...model.newCard.value, title: "mine", epic: 5 };
    const creating = model.create();
    await last("create").answer({ kind: "refused", code: "epic_not_found", message: "no" });
    await last("list").answer(done({ ...lines, epics }));
    assert.equal(await creating, false);
    return [model.newCard.value.title, model.newCard.value.epic, model.newProblem.value];
  };
  assert.deepEqual(await refuse([{ id: 6, name: "Help", cardCount: 0, doneCount: 0 }]), ["mine", null, "This epic was removed. Choose another one, or create the card without an epic."]);
  assert.deepEqual(await refuse([]), ["mine", null, "This epic was removed. You can create the card without an epic."]);
  void model.create();
  assert.deepEqual(sent("create").map(([, body]) => (body as { epic: number | null }).epic), [5, 5, null]);
});

test("a move ends with the list that has the card in its new place, also when a notice of the server reads the board again", async () => {
  const { model, calls, last } = board();
  void model.show(1);
  await last("list").answer(done({ ...lines, lines: [card(1)] }));
  let hasEnded = false;
  const moving = model.move(1, { place: "todo", before: null }).then(() => (hasEnded = true));
  await last("act").answer(done({ card: card(1, { place: "todo", version: 2 }) }));
  void model.show(1);
  const [ofMove, ofNotice] = calls.filter(({ name }) => name === "list").slice(-2);
  const moved = done({ ...lines, lines: [card(1, { place: "todo", version: 2 })] });
  await ofMove?.answer(moved);
  assert.equal(hasEnded, false);
  await ofNotice?.answer(moved);
  await moving;
  assert.equal(model.list.value?.lines[0]?.place, "todo");
});

test("a move ends when the project changes, without waiting for the board of the other one", async () => {
  const { model, calls, last } = board();
  void model.show(1);
  await last("list").answer(done({ ...lines, lines: [card(1)] }));
  const moving = model.move(1, { place: "todo", before: null });
  await last("act").answer(done({ card: card(1, { place: "todo", version: 2 }) }));
  const ofMove = last("list");
  void model.show(2);
  await ofMove.answer(done(lines));
  await moving;
  assert.equal(calls.at(-1)?.given[0], 2);
  assert.equal(model.list.value, null);
});

const places = ({ model }: Pick<ReturnType<typeof board>, "model">) => model.list.value?.lines.map(({ place }) => place);

test("a card that the hand let go is in its new place at once, and stays there in a list that is still old", async () => {
  const world = await listed();
  const { model, last, sent } = world;
  void model.move(1, { place: "todo", before: null }, 4);
  assert.deepEqual([places(world), model.isMoving()], [["todo"], true]);
  void model.refresh();
  await last("list").answer(done({ ...lines, lines: [line] }));
  assert.deepEqual(places(world), ["todo"]);
  await last("act").answer(done({ card: null }));
  await last("list").answer(done({ ...lines, lines: [{ ...line, place: "todo", version: 5 }] }));
  assert.deepEqual([places(world), model.isMoving(), sent("act")], [["todo"], false, [[1, 1, "move", { version: 4, place: "todo", before: null }]]]);
});

test("a drop that is refused, or has no answer, shows what the server has, and says so", async () => {
  for (const failure of [{ kind: "stale" }, { kind: "noAnswer" }] as const) {
    const world = await listed();
    void world.model.move(1, { place: "todo", before: null }, 4);
    await world.last("act").answer(failure as Sent<unknown>);
    assert.deepEqual(places(world), ["todo"]);
    await world.last("list").answer(done({ ...lines, lines: [{ ...line, place: "doing", version: 5 }] }));
    assert.deepEqual(places(world), ["doing"]);
    assert.notEqual(world.model.moveProblem.value, "");
  }
});

test("when the board can't be read after a drop without an answer, the card goes back", async () => {
  const world = await listed();
  void world.model.move(1, { place: "todo", before: null }, 4);
  await world.last("act").answer({ kind: "noAnswer" });
  await world.last("list").answer({ kind: "noAnswer" });
  assert.deepEqual(places(world), ["backlog"]);
});

test("the version that the user saw is sent, so a card that changed under the hand is refused", async () => {
  const world = await listed();
  void world.model.move(1, { place: "todo", before: null }, 3);
  assert.deepEqual([places(world), world.sent("act")], [["backlog"], [[1, 1, "move", { version: 3, place: "todo", before: null }]]]);
});

const waiting = { change: 6, recordedBy: 1, recordedAtMilliseconds: 2, message: 9, room: null, thread: null, words: "yes", writtenAtMilliseconds: 1, question: null, waitsBecause: ["noKey"] } as const;

test("the approval that waits is confirmed with its own number and the version that the user sees", async () => {
  const { model, sent, arrives } = await opened();
  void model.confirmApproval(6);
  await arrives({ waitingApproval: waiting, version: 2 });
  void model.confirmApproval(5);
  assert.deepEqual(sent("act"), []);
  void model.confirmApproval(6);
  assert.deepEqual(sent("act"), [[1, 1, "confirmApproval", { change: 6, version: 2 }]]);
});

test("a text that the user didn't see or didn't save blocks the confirmation", async () => {
  const { model, sent, arrives } = await opened();
  await arrives({ waitingApproval: waiting, details: "new", version: 2 });
  void model.confirmApproval(6);
  model.markRead();
  model.write("title", "mine");
  void model.confirmApproval(6);
  assert.deepEqual(sent("act"), []);
  model.dropChanges();
  void model.confirmApproval(6);
  assert.equal(sent("act").length, 1);
});

test("a confirmation says how it ended, and the card is read again when nothing waited anymore", async () => {
  const { model, last, sent, arrives, shown } = await opened();
  await arrives({ waitingApproval: waiting });
  const ended = model.confirmApproval(6);
  const read = sent("card").length;
  await last("act").answer({ kind: "refused", code: "not_waiting", message: "no" });
  assert.equal(sent("card").length, read + 1);
  await last("card").answer(done<CardAnswer>({ card: card(1), history: [], work: null, waitsFor: [], startedWaitingForIt: 0, nowMilliseconds: 1 }));
  await last("list").answer(done(lines));
  assert.deepEqual([await ended, shown().problem, shown().card.waitingApproval], ["notWaiting", "", undefined]);
});

const lineOf = (number: number): CardLineView => ({ project: 1, number, title: `card ${number}`, place: "done", isFixed: false, priority: null, kind: null, bot: null, createdBy: null, ideaOf: null, epic: null, version: 1, approval: null, work: null });
const foundIn = (matchCount: number, ...numbers: readonly number[]) => done<FilteredDoneAnswer>({ nowMilliseconds: 1, lines: numbers.map(lineOf), matchCount, doneCount: 400 });

async function filtering() {
  const world = board();
  void world.model.show(1);
  await world.last("list").answer(done({ ...lines, lines: [lineOf(400), lineOf(399)], doneCount: 400 }));
  void world.model.filterDone({ ...everything, text: "card" });
  const numbers = () => world.model.list.value?.lines.map(({ number }) => number);
  const first = world.last("foundInDone");
  return { ...world, first, numbers, found: () => world.model.foundInDone.value };
}

test("a filter looks in the whole column of Done, and what it finds comes after the cards that were loaded", async () => {
  const { model, first, numbers, found, sent, last } = await filtering();
  assert.deepEqual([found(), numbers()], [{ isLooking: true, matchCount: null, problem: "" }, [400, 399]]);
  await first.answer(foundIn(30, 400, 20));
  assert.deepEqual([found(), numbers()], [{ isLooking: false, matchCount: 30, problem: "" }, [400, 399, 20]]);
  void model.showMoreDone();
  assert.deepEqual(sent("foundInDone").map((given) => given[2]), [20, 40]);
  await last("foundInDone").answer(foundIn(30, 400, 20, 19));
  assert.deepEqual(numbers(), [400, 399, 20, 19]);
  void model.filterDone(everything);
  assert.deepEqual([found().matchCount, numbers(), sent("foundInDone").length], [null, [400, 399], 2]);
});

test("each Show more asks for 20 more than the page has, also when the list already had many that match", async () => {
  const { model, first, sent } = await filtering();
  await first.answer(foundIn(145, 400, 399));
  void model.showMoreDone(65);
  void model.showMoreDone(65);
  assert.deepEqual(sent("foundInDone").map((given) => given[2]), [20, 85, 105]);
});

test("a card that the filter hides is looked for in the whole list, until there is nothing older", async () => {
  const { model, first, sent, last } = await filtering();
  await first.answer(foundIn(1, 20));
  const more = model.readOlderDone();
  assert.deepEqual([sent("foundInDone").length, sent("list").at(-1)], [1, [1, 70]]);
  await last("list").answer(done({ ...lines, lines: [lineOf(400), lineOf(399), lineOf(20)], doneCount: 3 }));
  assert.equal(await more, true);
  const again = model.readOlderDone();
  await last("list").answer(done({ ...lines, lines: [lineOf(400), lineOf(399), lineOf(20)], doneCount: 3 }));
  assert.equal(await again, false);
});

test("a late answer never replaces the one of a newer filter, of no filter or of another project", async () => {
  const { model, first, numbers, found, last } = await filtering();
  void model.filterDone({ ...everything, text: "card 2" });
  await first.answer(foundIn(30, 20));
  assert.deepEqual([found().isLooking, numbers()], [true, [400, 399]]);
  const second = last("foundInDone");
  void model.filterDone(everything);
  await second.answer(foundIn(1, 2));
  assert.deepEqual([found().matchCount, numbers()], [null, [400, 399]]);
  void model.filterDone({ ...everything, text: "card" });
  const third = last("foundInDone");
  void model.show(2);
  await third.answer(foundIn(1, 2));
  assert.deepEqual([found().matchCount, model.list.value], [null, null]);
});

test("a lost answer says so, another try takes it away, and an answer that comes after 10 s still counts", async () => {
  const { model, first, found, last, later, numbers } = await filtering();
  await first.answer({ kind: "noAnswer" });
  assert.deepEqual(found(), { isLooking: false, matchCount: null, problem: "The older cards of Done can't be read now." });
  void model.lookAgainInDone();
  assert.deepEqual([found().isLooking, found().problem], [true, ""]);
  await later(10_000);
  assert.match(found().problem, /can't be read/);
  await last("foundInDone").answer(foundIn(1, 20));
  assert.deepEqual([found(), numbers()], [{ isLooking: false, matchCount: 1, problem: "" }, [400, 399, 20]]);
});

test("a change of the board looks again in Done, and keeps what was found until the answer", async () => {
  const { model, first, found, last, sent, numbers } = await filtering();
  await first.answer(foundIn(2, 400, 20));
  void model.refresh();
  assert.deepEqual([sent("foundInDone").length, found().isLooking, numbers()], [2, false, [400, 399, 20]]);
  await last("list").answer(done({ ...lines, lines: [lineOf(400), { ...lineOf(20), place: "doing" as const }], doneCount: 399 }));
  assert.deepEqual(numbers(), [400, 20]);
});
