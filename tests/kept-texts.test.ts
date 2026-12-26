import assert from "node:assert/strict";
import { setImmediate as settled } from "node:timers/promises";
import test from "node:test";
import type { CardAnswer, CardDetailsView } from "../contract/board.ts";
import type { AnsweredQuestion, QuestionContent } from "../contract/question.ts";
import { createBoardModel } from "../web/board/model.ts";
import { removedTexts } from "../web/board/removed-texts.ts";
import type { BoardRequests } from "../web/board/requests.ts";
import { cardName, cardTextIn, createKeptTexts, formTextIn, formTextOf, newCardIn, noteTextIn, questionName, questionTextIn, type CardText, type NewCardText, type QuestionText } from "../web/kept-texts.ts";
import { draftOf, written as writtenIn } from "../web/board/draft.ts";
import { partsOf, textsOfCard, withoutField } from "../web/other-texts.ts";
import { withField, written } from "../web/questions/choices.ts";
import { createQuestionModel } from "../web/questions/model.ts";
import { fromBeforeText } from "../web/questions/text.ts";

type Browser = Record<string, string>;

// The storage of a browser, with its texts as its own names.
function storageOf(saved: Browser): Storage {
  const methods = { getItem: (key: string) => saved[key] ?? null, setItem: (key: string, value: string) => void (saved[key] = value), removeItem: (key: string) => void delete saved[key] };
  return new Proxy(saved, { get: (_, name: string) => methods[name as keyof typeof methods] ?? saved[name] }) as unknown as Storage;
}

let tabs = 0;
function tab(saved: Browser, clock = { now: 1000 }) {
  const waits = new Set<() => void>();
  const texts = createKeptTexts({
    storage: () => storageOf(saved),
    now: () => clock.now,
    tab: `tab${(tabs += 1)}`,
    after: (_, run) => {
      waits.add(run);
      return () => void waits.delete(run);
    },
  });
  return { texts, clock, waits, pause: () => [...waits].forEach((run) => run()) };
}

test("a text is kept after a pause and not at each key, and leaves at once", () => {
  const saved: Browser = {};
  const { texts, waits, pause } = tab(saved);
  for (const text of ["a", "ab", "abc"]) texts.keep("t", "note.1", { text, writtenAt: 1 });
  assert.deepEqual([Object.keys(saved), waits.size], [[], 1]);
  pause();
  assert.deepEqual(tab(saved).texts.read("t", "note.1"), { text: "abc", writtenAt: 1 });
  assert.equal(tab(saved).texts.read("other", "note.1"), null);
  texts.keep("t", "note.1", { text: "abcd", writtenAt: 2 });
  texts.keep("t", "note.1", null);
  assert.deepEqual(saved, {});
  pause();
  assert.deepEqual(saved, {});
});

test("a tab never removes the text of another one, nor writes an older one over it", () => {
  const saved: Browser = {};
  const [one, other] = [tab(saved), tab(saved)];
  one.texts.keep("t", "note.1", { text: "first", writtenAt: 1 });
  one.texts.flush();
  other.texts.keep("t", "note.1", null);
  assert.notEqual(one.texts.read("t", "note.1"), null);
  other.texts.keep("t", "note.1", { text: "newer", writtenAt: 5 });
  other.texts.flush();
  one.texts.keep("t", "note.1", { text: "older", writtenAt: 3 });
  one.texts.flush();
  one.texts.keep("t", "note.1", null);
  assert.deepEqual(tab(saved).texts.read("t", "note.1"), { text: "newer", writtenAt: 5 });
});

test("two tabs with another text in the same place keep both, whichever writes last", () => {
  for (const [first, second] of [[1, 5], [5, 1]] as const) {
    const saved: Browser = {};
    const [one, other] = [tab(saved), tab(saved)];
    one.texts.keep("t", "note.1", { text: "one", writtenAt: first });
    one.texts.flush();
    other.texts.keep("t", "note.1", { text: "other", writtenAt: second });
    other.texts.flush();
    one.texts.keep("t", "note.1", { text: "one more", writtenAt: first });
    one.texts.flush();
    const next = tab(saved).texts;
    const [newest, oldest] = first > second ? ["one more", "other"] : ["other", "one more"];
    assert.equal((next.read("t", "note.1") as { readonly text: string }).text, newest);
    assert.deepEqual(next.others("t", "note.1").map(({ content }) => (content as { readonly text: string }).text), [oldest]);
    assert.deepEqual(next.names("t", "note."), ["note.1"]);
  }
});

test("a text that another page took and changed isn't lost when its first tab goes on", () => {
  const saved: Browser = {};
  const one = tab(saved);
  one.texts.keep("t", "note.1", { text: "one", writtenAt: 1 });
  one.texts.flush();
  const other = tab(saved);
  other.texts.read("t", "note.1");
  other.texts.keep("t", "note.1", { text: "changed", writtenAt: 2 });
  other.texts.flush();
  one.texts.keep("t", "note.1", { text: "one more", writtenAt: 3 });
  one.texts.flush();
  other.texts.keep("t", "note.1", { text: "changed again", writtenAt: 4 });
  other.texts.flush();
  assert.equal(Object.keys(saved).length, 2);
  other.texts.keep("t", "note.1", null);
  assert.deepEqual(tab(saved).texts.read("t", "note.1"), { text: "one more", writtenAt: 3 });
});

// The browser tells every other open tab what one of them changed.
function openTabs(saved: Browser) {
  const open: ReturnType<typeof tab>[] = [];
  return {
    open: () => {
      const one = tab(saved);
      open.push(one);
      one.texts.read("t", "note.1");
      return one;
    },
    write: (one: ReturnType<typeof tab>, text: string | null, writtenAt: number) => {
      const before = { ...saved };
      one.texts.keep("t", "note.1", text === null ? null : { text, writtenAt });
      one.texts.flush();
      for (const name of new Set([...Object.keys(before), ...Object.keys(saved)])) if (saved[name] !== before[name]) open.filter((other) => other !== one).forEach((other) => other.texts.follow(name, saved[name] ?? null));
    },
    // What a page that opens now finds, the newest first.
    found: () => {
      const { texts } = tab(saved);
      const own = texts.read("t", "note.1");
      return [own, ...texts.others("t", "note.1").map(({ content }) => content)].map((content) => (content as { readonly text: string } | null)?.text ?? null);
    },
  };
}

test("a tab that opens later and changes the text of an open one leaves both", () => {
  const { open, write, found } = openTabs({});
  const one = open();
  write(one, "in blue", 1);
  const other = open();
  write(other, "in green", 2);
  assert.deepEqual(found(), ["in green", "in blue"]);
  write(other, "in green, twice", 3);
  assert.deepEqual(found(), ["in green, twice", "in blue"]);
  write(other, null, 4);
  assert.deepEqual(found(), ["in blue"]);
  write(one, null, 5);
  assert.deepEqual(found(), [null]);
});

test("the text of an open tab stays also when that tab was reloaded, and three tabs leave no copy", () => {
  const saved: Browser = {};
  const before = openTabs(saved);
  before.write(before.open(), "in blue", 1);
  const { open, write, found } = openTabs(saved);
  open();
  open();
  write(open(), "in green", 2);
  assert.deepEqual(found(), ["in green", "in blue"]);
});

test("one tab that is reloaded and goes on leaves only its last text", () => {
  const saved: Browser = {};
  for (const [index, text] of ["in blue", "in blue, a long text", "in green"].entries()) {
    const { open, write } = openTabs(saved);
    write(open(), text, index + 1);
  }
  assert.deepEqual([openTabs(saved).found(), Object.keys(saved).length], [["in green"], 1]);
});

test("a tab that only read what another one is writing keeps no copy, and a discard doesn't come back", () => {
  const { open, write, found } = openTabs({});
  const writer = open();
  write(writer, "in", 1);
  const reader = open();
  write(writer, "in blue", 2);
  assert.deepEqual(found(), ["in blue"]);
  const last = open();
  write(last, null, 3);
  assert.deepEqual(found(), [null]);
  assert.notEqual(reader, last);
});

test("the same text of two tabs is one, and only the text that was seen is discarded", () => {
  const saved: Browser = {};
  const [one, other] = [tab(saved), tab(saved)];
  const write = ({ texts }: ReturnType<typeof tab>, text: string, writtenAt: number) => {
    texts.keep("t", "note.1", { text, writtenAt });
    texts.flush();
  };
  write(one, "same", 1);
  write(other, "same", 2);
  const next = tab(saved).texts;
  next.read("t", "note.1");
  assert.deepEqual([next.others("t", "note.1"), Object.keys(saved).length], [[], 1]);
  write(one, "different", 3);
  const [seen] = next.others("t", "note.1");
  assert.ok(seen);
  write(one, "different again", 4);
  next.changeOther("t", seen, null);
  const [present] = next.others("t", "note.1");
  assert.deepEqual(present?.content, { text: "different again", writtenAt: 4 });
  next.changeOther("t", present ?? seen, null);
  assert.deepEqual([next.others("t", "note.1"), Object.keys(saved).length], [[], 1]);
});

test("a browser that keeps nothing stops nothing, and a broken text is none", () => {
  const texts = createKeptTexts({ storage: () => assert.fail("no storage"), now: () => 1, tab: "one", after: () => () => {} });
  texts.keep("t", "note.1", { text: "a", writtenAt: 1 });
  texts.flush();
  texts.dropOld({ team: "t", bots: [] });
  assert.deepEqual([texts.read("t", "note.1"), texts.names("t", "note.")], [null, []]);
  assert.equal(tab({ "agents-guild.text.t.note.1": "{" }).texts.read("t", "note.1"), null);
  assert.deepEqual([cardTextIn({ comment: "a" }), noteTextIn({ text: 1 }), questionTextIn({ at: 0, choices: [{}] })], [null, null, null]);
});

test("the texts of the team stay, and the ones of another team leave after a month", () => {
  const saved: Browser = {};
  const { texts, clock } = tab(saved);
  for (const team of ["t", "gone"]) texts.keep(team, "note.1", { text: "a", writtenAt: 1 });
  texts.flush();
  clock.now += 29 * 24 * 60 * 60 * 1000;
  texts.dropOld({ team: "t", bots: [] });
  assert.equal(Object.keys(saved).length, 2);
  clock.now += 2 * 24 * 60 * 60 * 1000;
  texts.dropOld({ team: "t", bots: [] });
  assert.deepEqual(Object.keys(saved), ["agents-guild.text.t.note.1"]);
});

const answerWith = (text: string) => ({ at: 0, parts: "[]", choices: [{ options: [], text }], writtenAt: 1, wasTried: false });

test("the answers to a removed bot leave, in every tab and before the pause, and all the others stay", () => {
  const saved: Browser = {};
  const [one, other] = [tab(saved), tab(saved)];
  for (const name of [questionName(1, "r"), questionName(12, "r"), cardName(1, 1), "new-bot.1"]) one.texts.keep("t", name, answerWith("a"));
  one.texts.keep("gone", questionName(1, "r"), answerWith("a"));
  one.texts.flush();
  other.texts.keep("t", questionName(1, "r"), answerWith("b"));
  other.texts.flush();
  one.texts.keep("t", questionName(1, "late"), answerWith("c"));
  assert.equal(Object.keys(saved).filter((key) => key.includes("question.1.")).length, 3);
  one.texts.dropOld({ team: "t", bots: [12] });
  one.texts.flush();
  assert.deepEqual(one.texts.names("t", ""), [questionName(12, "r"), cardName(1, 1), "new-bot.1"]);
  assert.deepEqual(one.texts.names("gone", ""), [questionName(1, "r")]);
});

test("no answer leaves while the page has no list of bots, or while its bot is in the list", () => {
  const saved: Browser = {};
  const { texts } = tab(saved);
  texts.keep("t", questionName(1, "r"), { writtenAt: 1 });
  texts.flush();
  texts.keep("t", questionName(1, "late"), { writtenAt: 1 });
  texts.dropOld(null);
  texts.dropOld({ team: "t", bots: [1] });
  texts.flush();
  assert.deepEqual(texts.names("t", ""), [questionName(1, "r"), questionName(1, "late")]);
});

const card = (changes: Partial<CardDetailsView> = {}): CardDetailsView => ({ project: 1, number: 1, title: "door", details: "old", doneWhen: "", place: "backlog", isFixed: false, priority: null, kind: null, bot: null, createdBy: null, ideaOf: null, epic: null, version: 1, approval: null, ...changes });

async function openCard(kept: Map<string, CardText>, present = card(), comment: BoardRequests["comment"] = async () => ({ kind: "noAnswer" })) {
  const answer: CardAnswer = { card: present, history: [], work: null, waitsFor: [], startedWaitingForIt: 0, nowMilliseconds: 1 };
  const requests = {
    list: async () => ({ kind: "noAnswer" }),
    card: async () => ({ kind: "done", answer }),
    check: async () => ({ kind: "noAnswer" }),
    comment,
    act: async () => ({ kind: "done", answer: { card: { ...present, details: "new", version: 9 } } }),
  } as unknown as BoardRequests;
  let ids = 0;
  const texts = {
    read: (_: number, number: number) => kept.get(String(number)) ?? null,
    keep: (_: number, number: number, text: CardText | null) => void (text ? kept.set(String(number), text) : kept.delete(String(number))),
    now: () => 77,
  };
  const model = createBoardModel(requests, () => `id${(ids += 1)}`, (value) => ({ value }), undefined, texts);
  await model.show(1);
  await model.open(1);
  return { model, shown: () => model.opened.value ?? assert.fail("no card") };
}

test("what was written in a card comes back in another page, with its hour, and shows the two sides when the card changed", async () => {
  const kept = new Map<string, CardText>();
  const { model } = await openCard(kept);
  assert.equal(kept.size, 0);
  model.write("details", "new");
  model.writeComment("which blue?");
  const same = await openCard(kept);
  assert.deepEqual([same.shown().draft.values.details, same.shown().comment, same.shown().cameBack, same.shown().writtenAt], ["new", "which blue?", ["details", "comment"], { details: 77, comment: 77 }]);
  assert.deepEqual(same.shown().draft.changedUnder, []);
  const changed = await openCard(kept, card({ details: "theirs", version: 2 }));
  assert.deepEqual([changed.shown().draft.values.details, changed.shown().draft.changedUnder], ["new", ["details"]]);
});

test("a text of a card leaves when it is saved, sent or discarded, also after the card is closed", async () => {
  const kept = new Map<string, CardText>();
  await (async () => {
    const { model } = await openCard(kept);
    model.write("details", "new");
    await model.save();
    assert.equal(kept.size, 0);
    model.write("details", "newer");
    model.dropChanges();
    assert.equal(kept.size, 0);
  })();
  const { promise, resolve } = Promise.withResolvers<Awaited<ReturnType<BoardRequests["comment"]>>>();
  const { model } = await openCard(kept, card(), () => promise);
  model.writeComment("which blue?");
  const sending = model.comment();
  model.close();
  assert.equal(kept.get("1")?.sentComment?.content, "which blue?");
  resolve({ kind: "done", answer: { card: card(), change: 1 } } as never);
  await sending;
  assert.equal(kept.size, 0);
});

test("a comment without an answer goes again from another page with the same identifier", async () => {
  const kept = new Map<string, CardText>();
  const sent: unknown[] = [];
  const comment: BoardRequests["comment"] = async (_, __, body) => {
    sent.push(body);
    return { kind: "noAnswer" };
  };
  const first = await openCard(kept, card(), comment);
  first.model.writeComment("which blue?");
  await first.model.comment();
  const next = await openCard(kept, card(), comment);
  await next.model.comment();
  assert.deepEqual(sent, [{ id: "id1", text: "which blue?" }, { id: "id1", text: "which blue?" }]);
});

test("the reason and what is missing come back, and leave when they are sent or erased", async () => {
  const kept = new Map<string, CardText>();
  const { model } = await openCard(kept);
  model.writeReason("it is clear");
  model.writeMissing("the frame");
  const next = await openCard(kept);
  assert.deepEqual([next.shown().reason, next.shown().missing, next.shown().isSendingBack, next.shown().cameBack, next.shown().writtenAt], ["it is clear", "the frame", true, ["reason", "missing"], { reason: 77, missing: 77 }]);
  await next.model.decide("approve");
  assert.deepEqual([kept.get("1")?.reason, kept.get("1")?.missing], ["", "the frame"]);
  next.model.writeMissing("");
  assert.equal(kept.size, 0);
});

test("a text of a card that an older page kept has no reason and nothing missing", () => {
  const old = { draft: null, comment: "which blue?", sentComment: null, answer: { text: "", question: null }, sentToBot: null, writtenAt: { comment: 1 } };
  assert.deepEqual(cardTextIn(old), { ...old, reason: "", missing: "" });
});

function newCardTab(kept: Map<number, NewCardText>, create: BoardRequests["create"] = async () => ({ kind: "noAnswer" }), identifier = "id1") {
  const requests = { list: async () => ({ kind: "noAnswer" }), create } as unknown as BoardRequests;
  const texts = { read: (project: number) => newCardIn(kept.get(project)), keep: (project: number, text: NewCardText | null) => void (text ? kept.set(project, text) : kept.delete(project)), now: () => 77 };
  const model = createBoardModel(requests, () => identifier, (value) => ({ value }), undefined, undefined, texts);
  const write = (title: string) => void (model.newCard.value = { ...model.newCard.value, title });
  return { model, write };
}

test("a new card comes back in another page, one for each project, and leaves when it is erased", async () => {
  const kept = new Map<number, NewCardText>();
  const first = newCardTab(kept);
  await first.model.show(1);
  first.write("the door");
  assert.equal(first.model.newCameBackAt(), null);
  await first.model.show(2);
  first.write("the roof");
  const next = newCardTab(kept);
  await next.model.show(1);
  assert.deepEqual([next.model.newCard.value.title, next.model.newCameBackAt()], ["the door", 77]);
  await next.model.show(2);
  assert.equal(next.model.newCard.value.title, "the roof");
  next.write("");
  assert.deepEqual([[...kept.keys()], next.model.newCameBackAt()], [[1], null]);
});

test("a new card without an answer goes again from another page with the same identifier, and leaves when it is created", async () => {
  const kept = new Map<number, NewCardText>();
  const sent: string[] = [];
  const first = newCardTab(kept, async (_, body) => {
    sent.push((body as { readonly id: string }).id);
    return { kind: "noAnswer" };
  });
  await first.model.show(1);
  first.write("the door");
  await first.model.create();
  const next = newCardTab(kept, async (_, body) => {
    sent.push((body as { readonly id: string }).id);
    return { kind: "done", answer: { card: card() } } as never;
  }, "id2");
  await next.model.show(1);
  await next.model.create();
  assert.deepEqual([sent, kept.size, next.model.newCard.value.title, next.model.newCameBackAt()], [["id1", "id1"], 0, "", null]);
});

test("a new card that the browser has broken is none", () => {
  const whole = { title: "door", details: "", doneWhen: "", priority: "high", cardKind: null, bot: 1, epic: null, sent: null, writtenAt: 1 };
  assert.deepEqual([newCardIn(whole), newCardIn({ ...whole, priority: "huge" }), newCardIn({ ...whole, bot: "1" }), newCardIn({ ...whole, title: 1 }), newCardIn(null)], [whole, null, null, null, null]);
});

test("the board shows a kept text only when the server says that its card isn't there", async () => {
  const kept = new Map<string, CardText>();
  const { model } = await openCard(kept);
  model.write("details", "new");
  model.writeComment("which blue?");
  const asked: number[] = [];
  const look = (shown: readonly number[], isThere: boolean) =>
    removedTexts(new Set(shown), {
      names: () => [cardName(1, 1)],
      read: () => kept.get("1"),
      isRemoved: async (number) => {
        asked.push(number);
        return !isThere;
      },
    });
  assert.deepEqual([await look([1], false), asked], [[], []]);
  assert.deepEqual(await look([], true), []);
  assert.deepEqual(await look([], false), [{ number: 1, text: "new\n\nwhich blue?" }]);
});

const part = { question: "Which?", header: "Color", options: [{ label: "red", description: "" }], acceptsSeveral: false };

function asking(kept: Map<string, QuestionText>, parts = [part], answer: () => Promise<AnsweredQuestion | null> = async () => null) {
  const model = createQuestionModel({
    now: () => 77,
    after: () => () => {},
    cell: (value) => ({ value }),
    texts: { requests: () => [...kept.keys()], read: (request) => kept.get(request) ?? null, keep: (request, text) => void (text ? kept.set(request, text) : kept.delete(request)) },
    requests: {
      read: async (request) => ({ kind: "done", answer: { request, input: "", parts } satisfies QuestionContent }),
      answer: async () => {
        const done = await answer();
        return done ? { kind: "done", answer: done } : { kind: "refused", refusal: { code: "no_answer", message: "", address: null } };
      },
    },
  });
  const show = async (request: string) => {
    model.follow({ open: { request, askedAtMilliseconds: 0, parts: 1, answer: { kind: "here" } }, last: null });
    await settled();
  };
  const write = (request: string, text: string) => {
    model.change(request, 0, withField);
    model.change(request, 0, (choice) => written(choice, text));
  };
  return { model, show, write };
}

test("an answer that wasn't sent comes back to the same question, and leaves when it is sent", async () => {
  const kept = new Map<string, QuestionText>();
  const first = asking(kept);
  await first.show("one");
  first.write("one", "a dark one");
  const next = asking(kept, [part], async () => ({ kind: "sent" }));
  await next.show("one");
  assert.deepEqual([next.model.draft.value.choices[0]?.text, next.model.cameBackAt.value, next.model.fromBefore.value], ["a dark one", 77, []]);
  await next.model.send("one");
  assert.equal(kept.size, 0);
});

test("an answer to a question that isn't open is only shown, and one to a changed question isn't put in it", async () => {
  const kept = new Map<string, QuestionText>();
  const first = asking(kept);
  await first.show("one");
  first.write("one", "a dark one");
  const changed = asking(kept, [{ ...part, options: [{ label: "blue", description: "" }] }]);
  await changed.show("one");
  assert.deepEqual([changed.model.draft.value.choices[0]?.text, changed.model.fromBefore.value.length], [null, 1]);
  const other = asking(kept);
  await other.show("two");
  assert.deepEqual(other.model.fromBefore.value, [{ request: "one", text: "a dark one", wasTried: false }]);
  other.model.discardBefore("one");
  assert.deepEqual([other.model.fromBefore.value, kept.size], [[], 0]);
});

test("a text whose sending had no answer never says that it wasn't sent", async () => {
  const kept = new Map<string, QuestionText>();
  const { model, show, write } = asking(kept);
  await show("one");
  write("one", "a dark one");
  await model.send("one");
  const [before] = asking(kept).model.fromBefore.value;
  assert.match(fromBeforeText("maple", before ?? assert.fail(), null), /doesn't know if maple received/);
  const answered = new Map<string, QuestionText>();
  const other = asking(answered, [part], async () => ({ kind: "alreadyAnswered", from: "terminal", answers: [] }));
  await other.show("one");
  other.write("one", "a dark one");
  await other.model.send("one");
  assert.equal(answered.get("one")?.wasTried, false);
  const last = { request: "one", closedAtMilliseconds: 1, how: "answeredInTerminal" } as const;
  assert.match(fromBeforeText("maple", { request: "one", wasTried: false }, last), /already has an answer/);
  assert.match(fromBeforeText("maple", { request: "two", wasTried: false }, last), /doesn't have this question open/);
});

test("a form without a text isn't kept, and one with other fields is none", () => {
  assert.equal(formTextOf({ branch: " ", prompt: "" }, 1), null);
  const kept = formTextOf({ branch: "", prompt: "Paint it" }, 1);
  assert.deepEqual(formTextIn(kept, ["branch", "prompt"]), { texts: { branch: "", prompt: "Paint it" }, writtenAt: 1, wasTried: false });
  assert.deepEqual([formTextIn(kept, ["name"]), formTextIn({ texts: { prompt: 1 }, writtenAt: 1, wasTried: false }, ["prompt"]), formTextIn(null, [])], [null, null, null]);
});

test("a text of another tab leaves one field at a time, and a choice alone isn't a text", () => {
  const before = draftOf(card());
  const draft = writtenIn(writtenIn(before, "details", "new"), "priority", "high");
  const whole: CardText = { draft, comment: "which blue?", reason: "", missing: " ", sentComment: null, answer: { text: "", question: null }, sentToBot: null, writtenAt: { details: 1, comment: 2 } };
  assert.deepEqual(textsOfCard(whole), { details: "new", comment: "which blue?" });
  const rest = withoutField(whole, "details");
  assert.deepEqual([rest && textsOfCard(rest), rest?.draft?.values.priority], [{ comment: "which blue?" }, "high"]);
  assert.equal(rest && withoutField(rest, "comment"), null);
});

test("the text of another tab in a form names only the fields that are different", () => {
  const names = { title: "Title", details: "Details", doneWhen: "Done when" };
  assert.deepEqual(partsOf(names, { title: "door", details: "blue", doneWhen: " " }, { title: "door", details: "", doneWhen: "" }), [{ name: "Details", text: "blue" }]);
});
