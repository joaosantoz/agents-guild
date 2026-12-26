import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import test, { type TestContext } from "node:test";
import type { NoteChangeView, CommandNote, NoteChangesAnswer, NoteListAnswer } from "../contract/notes.ts";
import type { BotView } from "../contract/team.ts";
import { comparedText, mostNotesOfBot } from "../server/core/team/notes.ts";
import { announcedNotes, createNotesPage } from "../server/core/team/notes-page.ts";
import { createChangeList, createNoteList, type NoteList, type PartList } from "../web/notes/list.ts";
import { noteRequests } from "../web/notes/requests.ts";
import { alreadyText, changeTitle, authorsKey, decisionText, noteTitle, removalsToUndo, savedText } from "../web/notes/text.ts";
import { sessions, teamIn } from "./command-team.ts";
import { run } from "./running.ts";
import { fakeSession, until } from "./sessions.ts";
import { rowsIn, writeIn } from "./team-folders.ts";

const manyNotes = "insert into note (project, text, same_as, author, is_decision, created_ms) with recursive n (i) as (select 1 union all select i + 1 from n where i < 120) select 1, 'x' || i, 'x' || i, 'user', i <= 60, 1 from n";
const note: CommandNote = { id: 4, text: "x", author: { kind: "bot", name: "ant", isRemoved: false }, isDecision: false, createdAtMilliseconds: new Date(2026, 0, 5, 14, 0).getTime() };

const broken = () => {
  throw new Error("closed");
};
const plain = (text: string) => text.replaceAll("\u202f", " ");

async function place(context: TestContext) {
  const team = await teamIn(context);
  writeIn(team.path, sessions);
  const page = createNotesPage(team.notes, () => 7);
  const addAs = (session: number, text: string) => team.notes.add({ kind: "session", session }, { text, sameAs: comparedText(text), isDecision: false }, mostNotesOfBot, 5);
  const rows = (columns: string) => rowsIn(team.path, `select ${columns} from note order by id`);
  return { ...team, page, addAs, rows };
}

function followed(ask: (path: string) => Promise<Response>) {
  const lists: NoteList[] = [];
  return { lists, list: createNoteList(noteRequests(ask, 1), (next) => lists.push(next)) };
}

test("a note of a bot becomes a decision of the user, and a second time changes nothing", async (context) => {
  const { page, addAs, rows } = await place(context);
  addAs(1, "Use tabs");
  const before = page.revision();
  assert.deepEqual(page.decide(1, 1, "Use tabs"), { kind: "decided", note: 2 });
  assert.notEqual(page.revision(), before);
  const saved = rows("text, author, author_bot, is_decision, created_ms, removed_ms, removed_by");
  assert.deepEqual(saved, [["Use tabs", "bot", 1, 0, 5, 7, "user"], ["Use tabs", "user", null, 1, 7, null, null]]);
  assert.deepEqual([page.decide(1, 1, "Use tabs"), page.decide(1, 2, "Use tabs")], [{ kind: "alreadyDecided", note: 2 }, { kind: "alreadyDecided", note: 2 }]);
  assert.deepEqual(rows("text, author, author_bot, is_decision, created_ms, removed_ms, removed_by"), saved);
  assert.deepEqual(addAs(1, "use tabs"), { kind: "alreadyThere", note: 2 });
});

test("the removal that made a note a decision says the number of that decision", async (context) => {
  const { path, notes, addAs } = await place(context);
  const pageAt = (now: number) => createNotesPage(notes, () => now);
  const removals = (project = 1) => {
    const listed = pageAt(0).changes(project, null);
    return listed.kind === "changes" ? listed.changes.map(({ note: changed, kind, decidedAs }) => [changed, kind, decidedAs]) : [];
  };
  addAs(1, "Use tabs");
  pageAt(7).decide(1, 1, "Use tabs");
  assert.deepEqual(removals(), [[1, "removed", 2]]);
  pageAt(8).remove(1, 2);
  assert.deepEqual(removals(), [[2, "removed", undefined], [1, "removed", 2]]);

  addAs(1, "Only removed");
  pageAt(9).remove(1, 3);
  pageAt(10).add(1, "Only removed", true);
  assert.deepEqual(removals()[0], [3, "removed", undefined], "written again at another hour");

  writeIn(path, "insert into project (id, name, card_prefix) values (90, 'other', 'OTHER')");
  const other = 90;
  pageAt(11).add(1, "In both", false);
  pageAt(12).remove(1, 5);
  pageAt(12).add(other, "In both", true);
  assert.deepEqual(removals()[0], [5, "removed", undefined], "a decision of another project");
  assert.deepEqual(removals(other), []);

  pageAt(13).add(1, "Same hour", false);
  pageAt(14).remove(1, 7);
  pageAt(14).add(1, "Another text", true);
  pageAt(14).add(1, "Same hour", false);
  assert.deepEqual(removals()[0], [7, "removed", undefined], "another text, and a note that isn't a decision");

  addAs(1, "Of the bot");
  notes.remove({ kind: "session", session: 1 }, 10, 15);
  pageAt(15).add(1, "Of the bot", true);
  assert.deepEqual(removals()[0], [10, "removed", undefined], "a bot removed it");

  pageAt(16).add(1, "Brought back", false);
  pageAt(17).remove(1, 12);
  pageAt(18).restore(1, 12);
  pageAt(18).decide(1, 12, "Brought back");
  assert.deepEqual(removals().slice(0, 2), [[12, "removed", 13], [12, "restored", undefined]]);

  pageAt(19).add(1, "First a decision", true);
  pageAt(19).remove(1, 14);
  pageAt(19).add(1, "First a decision", false);
  pageAt(19).remove(1, 15);
  assert.deepEqual(removals()[0], [15, "removed", undefined], "the decision came before the note");
});

test("a decision with the text of a note that exists makes that note a decision, once", async (context) => {
  const { page, addAs, rows } = await place(context);
  addAs(1, "Use tabs");
  assert.deepEqual(page.add(1, "use  tabs", false), { kind: "alreadyThere", note: 1 });
  assert.deepEqual([page.add(1, "use  tabs", true), page.add(1, "use  tabs", true)], [{ kind: "added", note: 2 }, { kind: "alreadyThere", note: 2 }]);
  assert.deepEqual(rows("text, author, is_decision, removed_by"), [["Use tabs", "bot", 0, "user"], ["Use tabs", "user", 1, null]]);
});

test("a removed note or one of another project doesn't become a decision", async (context) => {
  const { page, addAs, rows } = await place(context);
  addAs(1, "Use tabs");
  assert.deepEqual([page.decide(2, 1, "Use tabs"), page.decide(1, 9, "Use tabs")], [{ kind: "notFound" }, { kind: "notFound" }]);
  page.remove(1, 1);
  assert.deepEqual(page.decide(1, 1, "Use tabs"), { kind: "removed" });
  assert.equal(rows("id").length, 1);
});

test("a note that a bot edited after the user read it doesn't become a decision", async (context) => {
  const { page, addAs, rows, notes } = await place(context);
  addAs(1, "Use tabs");
  notes.edit({ kind: "session", session: 1 }, 1, { text: "Merge alone", sameAs: "mergealone" }, 6);
  assert.deepEqual(page.decide(1, 1, "Use tabs"), { kind: "textChanged" });
  assert.deepEqual(rows("text, is_decision, removed_ms"), [["Merge alone", 0, null]]);
  assert.deepEqual(page.decide(1, 1, "Merge alone"), { kind: "decided", note: 2 });
});

test("the user brings back any removed note, with its number, text, author and date, and a second time changes nothing", async (context) => {
  const { page, addAs, notes, rows } = await place(context);
  const bot = { kind: "session", session: 1 } as const;
  addAs(1, "Of the bot");
  addAs(1, "Removed by the user");
  page.add(1, "Of the user", false);
  page.add(1, "Decided", true);
  const all = "id, text, author, author_bot, is_decision, created_ms, removed_ms, removed_by, removed_by_bot";
  const before = rows(all);
  notes.remove(bot, 1, 6);
  [2, 3, 4].forEach((id) => page.remove(1, id));
  for (const id of [1, 2, 3, 4]) assert.deepEqual([page.restore(1, id), page.restore(1, id)], [{ kind: "restored" }, { kind: "notRemoved" }], String(id));
  assert.deepEqual(rows(all), before);
  const listed = page.changes(1, null);
  assert.deepEqual(listed.kind === "changes" && listed.changes.slice(0, 4).map(({ note: changed, kind, by, before: text }) => [changed, kind, by.kind, text]), [[4, "restored", "user", "Decided"], [3, "restored", "user", "Of the user"], [2, "restored", "user", "Removed by the user"], [1, "restored", "user", "Of the bot"]]);
  assert.equal(listed.kind === "changes" && listed.changes.length, 8);
});

test("a note doesn't come back beside an active one with its text, nor from another project", async (context) => {
  const { page, addAs, rows } = await place(context);
  addAs(1, "Use tabs");
  page.remove(1, 1);
  page.add(1, "use  TABS", false);
  const before = rows("id, removed_ms");
  assert.deepEqual([page.restore(1, 1), page.restore(2, 1), page.restore(1, 9), page.restore(9, 1)], [{ kind: "alreadyThere", note: 2 }, { kind: "notFound" }, { kind: "notFound" }, { kind: "notACaller" }]);
  assert.deepEqual(rows("id, removed_ms"), before);
});

test("the limit of the notes of a bot doesn't stop the user", async (context) => {
  const { page, addAs, notes } = await place(context);
  for (let index = 1; index <= mostNotesOfBot; index += 1) addAs(1, `Note ${index}`);
  notes.remove({ kind: "session", session: 1 }, 1, 6);
  addAs(1, "One more");
  assert.equal(notes.restore({ kind: "session", session: 1 }, 1, mostNotesOfBot, 6).kind, "tooMany");
  assert.deepEqual(page.restore(1, 1), { kind: "restored" });
});

test("after the user brings a text back, a bot can write it again until the user removes it again", async (context) => {
  const { page, addAs, notes } = await place(context);
  const bot = { kind: "session", session: 1 } as const;
  addAs(1, "Use tabs");
  page.remove(1, 1);
  page.add(1, "use tabs", false);
  page.remove(1, 2);
  assert.deepEqual(addAs(1, "Use tabs"), { kind: "removedByUser" });
  page.restore(1, 1);
  notes.remove(bot, 1, 8);
  assert.deepEqual(notes.restore(bot, 2, mostNotesOfBot, 8), { kind: "notYours" }, "a note of the user");
  assert.deepEqual(addAs(1, "Use tabs"), { kind: "added", note: 3 });
  page.remove(1, 3);
  assert.deepEqual([addAs(1, "Use tabs"), notes.restore(bot, 1, mostNotesOfBot, 9)], [{ kind: "removedByUser" }, { kind: "removedByUser" }]);
});

test("a bot never brings back a note that the user removed, not even when its text is free again", async (context) => {
  const { page, addAs, notes, board } = await place(context);
  board.setOrganizer(1, true, 1);
  const bot = { kind: "session", session: 1 } as const;
  addAs(1, "Use tabs");
  page.remove(1, 1);
  page.add(1, "Use tabs", false);
  page.remove(1, 2);
  page.restore(1, 2);
  notes.remove(bot, 2, 8);
  assert.deepEqual(notes.restore(bot, 1, mostNotesOfBot, 9), { kind: "removedByUser" });
});

test("a failure while a note becomes a decision keeps the note", async (context) => {
  const { page, addAs, rows, path } = await place(context);
  addAs(1, "Use tabs");
  writeIn(path, "create trigger broken before insert on note begin select raise(abort, 'stopped'); end");
  assert.throws(() => page.decide(1, 1, "Use tabs"), /stopped/);
  assert.deepEqual(rows("id, removed_ms"), [[1, null]]);
});

test("the mark changes with every note added or removed, and a database that fails gives none", async (context) => {
  const { page, addAs, notes } = await place(context);
  const marks = [page.revision()];
  const follow = (change: () => unknown) => {
    change();
    marks.push(page.revision());
  };
  follow(() => addAs(1, "a"));
  follow(() => addAs(2, "b"));
  follow(() => page.remove(1, 1));
  follow(() => page.remove(1, 2));
  follow(() => page.add(1, "c", false));
  assert.equal(new Set(marks).size, 6);
  assert.equal(createNotesPage({ ...notes, revision: broken }, () => 1).revision(), null);
});

test("each write tells the page once, after it is saved, and a reading tells nothing", async (context) => {
  const { notes, rows } = await place(context);
  const told: number[] = [];
  const page = createNotesPage(announcedNotes(notes, () => told.push(rows("id").length + rows("removed_ms").flat().filter((removed) => removed !== null).length)), () => 7);
  page.add(1, "a", false);
  page.decide(1, 1, "a");
  page.remove(1, 2);
  page.list(1, null);
  page.revision();
  page.changes(1, null);
  assert.deepEqual(told, [1, 3, 4]);
});

test("the list keeps its parts in order when notes come and go, without a repeated or a lost one", async (context) => {
  const { page, path } = await place(context);
  writeIn(path, manyNotes);
  const { lists, list } = followed(async (path_) => {
    const after = new URL(path_, "http://x").searchParams.get("after");
    return Response.json(page.list(1, after === null ? null : Number(after)));
  });
  const ids = () => lists.at(-1)?.notes.map(({ id }) => id);
  const stored = () => rowsIn(path, "select id from note where removed_ms is null order by is_decision desc, id desc").flat();
  await list.refresh();
  assert.deepEqual([ids()?.length, lists.at(-1)?.left], [50, 70]);
  await list.more();
  assert.deepEqual([ids(), lists.at(-1)?.left], [stored().slice(0, 100), 20]);
  page.add(1, "new decision", true);
  page.remove(1, 30);
  page.remove(1, 11);
  await Promise.all([list.refresh(), list.refresh()]);
  assert.deepEqual([lists.length, ids(), lists.at(-1)?.left], [3, stored().slice(0, 100), 19]);
  await list.more();
  await list.more();
  assert.deepEqual([ids(), lists.at(-1)?.left], [stored(), 0]);
});

test("a list that can't be read keeps what it had, and an empty one is known only after an answer", async () => {
  let isBroken = true;
  const { lists, list } = followed(async () => (isBroken ? new Response(null, { status: 500 }) : Response.json({ notes: [note], left: 1 })));
  await list.refresh();
  assert.deepEqual(lists.at(-1), { notes: [], left: 0, isRead: false, problem: "The notes couldn't be read. Try again." });
  isBroken = false;
  await list.refresh();
  isBroken = true;
  await list.more();
  assert.deepEqual([lists.at(-1)?.notes.length, lists.at(-1)?.isRead, lists.at(-1)?.problem], [1, true, "The notes couldn't be read. Try again."]);
});

test("the page says who wrote a note and what a decision changes", () => {
  const now = note.createdAtMilliseconds;
  const byUser: CommandNote = { ...note, author: { kind: "user" } };
  assert.deepEqual([note, { ...note, author: { kind: "bot", name: "ant", isRemoved: true } } as const, byUser].map((given) => plain(noteTitle(given, now))), ["ant · 14:00", "ant (removed) · 14:00", "You · 14:00"]);
  assert.equal(plain(noteTitle({ ...byUser, editedBy: { kind: "bot", name: "bay", isRemoved: false } }, now)), "You, edited by bay · 14:00");
  assert.match(decisionText(note), /becomes a note of yours.*ant can't remove it/);
  assert.doesNotMatch(decisionText(byUser), /yours/);
  assert.deepEqual([savedText({ kind: "saved", note: 1 }), savedText({ kind: "alreadyThere", note: 1 })], ["Note 1 is saved.", "Note 1 already says this, so nothing was saved."]);
  const bot = { id: 1, project: 1, name: "ant" } as BotView;
  assert.notEqual(authorsKey([bot], 1), authorsKey([{ ...bot, name: "bay" }], 1));
  assert.equal(authorsKey([bot], 1), authorsKey([bot, { ...bot, id: 2, project: 2 }], 1));
});

test("the server saves, decides and removes notes only for the page of the user, and its state has no text of them", async (context) => {
  const session = fakeSession(context);
  mkdirSync(`${session.folder}/home`);
  const server = await run(context, { ...session, options: { ...session.options, environment: { ...session.options.environment, HOME: `${session.folder}/home` } } }, { team: { folder: `${session.folder}/team` } });
  const headers = { Authorization: `Bearer ${server.token}`, Origin: server.origin, "Content-Type": "application/json" };
  const ask = (path: string, body?: unknown, sent: Readonly<Record<string, string>> = headers) => fetch(`${server.origin}${path}`, { headers: sent, ...(body !== undefined && { method: "POST", body: JSON.stringify(body) }) });
  const outcome = async (path: string, body?: unknown, sent = headers) => {
    const response = await ask(`/api/notes/${path}`, body, sent);
    const text = await response.text();
    return `${response.status} ${text ? (JSON.parse(text).error?.code ?? "") : ""}`.trim();
  };
  for (const name of ["one", "two"]) await ask("/api/team/projects", { name, cardPrefix: name.toUpperCase() });
  const first = server.states.at(-1)?.notes;
  const page = noteRequests(ask, 1);
  assert.deepEqual(await page.save({ text: "  SECRET <b>", isDecision: false }), { kind: "done", answer: { kind: "saved", note: 1 } });
  assert.deepEqual(await page.save({ text: "secret <b>", isDecision: false }), { kind: "done", answer: { kind: "alreadyThere", note: 1 } });
  await until(() => server.states.at(-1)?.notes !== first);
  assert.deepEqual([await page.decide({ id: 1, text: "SECRET <b>" }), await page.decide({ id: 1, text: "SECRET <b>" })], [{ kind: "done", answer: null }, { kind: "done", answer: null }]);
  const listed = await page.list(null);
  assert.deepEqual(listed.kind === "done" && listed.answer.notes.map(({ id, text, isDecision, author }) => [id, text, isDecision, author.kind]), [[2, "SECRET <b>", true, "user"]]);
  assert.deepEqual([await outcome("1/2/decide", { text: "SECRET" }), await outcome("1/2/decide", {})], ["409 note_changed", "400 invalid_body"]);
  assert.deepEqual(await page.save({ text: "a\nb", isDecision: false }), { kind: "refused", message: "A note is one line, without tabs, control characters or characters that change the direction of the text." });
  const refused = [outcome("9"), outcome("9", { text: "x", isDecision: false }), outcome("1?after=x"), outcome("1?after=99"), outcome("1", { text: "x" }), outcome("1", { text: 1, isDecision: true }), outcome("2/2/remove", {}), outcome("2/2/decide", { text: "x" }), outcome("1/9/remove", {})];
  assert.deepEqual(await Promise.all(refused), ["404 project_not_found", "404 project_not_found", "400 invalid_place", "404 note_not_found", "400 invalid_body", "400 invalid_body", "404 note_not_found", "404 note_not_found", "404 note_not_found"]);
  assert.deepEqual([await outcome("1", undefined, { ...headers, Authorization: "Bearer x" }), await outcome("1/2/remove", {}, { ...headers, Origin: "http://other.test" })], ["401 token_refused", "403 origin_refused"]);
  assert.deepEqual([await page.remove({ id: 2 }), await page.remove({ id: 2 }), await outcome("1/1/decide", { text: "SECRET <b>" })], [{ kind: "done", answer: null }, { kind: "done", answer: null }, "409 note_removed"]);
  const restored = async (path: string) => {
    const response = await ask(`/api/notes/${path}/restore`, {});
    return [response.status, response.ok ? await response.json() : null];
  };
  assert.deepEqual([await restored("1/2"), await restored("1/2"), await restored("1/1")], [[200, { kind: "restored", note: 2 }], [200, { kind: "restored", note: 2 }], [200, { kind: "alreadyThere", note: 2 }]]);
  assert.deepEqual([await outcome("2/2/restore", {}), await outcome("1/9/restore", {}), await outcome("9/2/restore", {}), await outcome("1/2/restore", {}, { ...headers, Origin: "http://other.test" })], ["404 note_not_found", "404 note_not_found", "404 note_not_found", "403 origin_refused"]);
  assert.deepEqual(await page.remove({ id: 2 }), { kind: "done", answer: null });
  const history = (await (await ask("/api/notes/1/changes")).json()) as NoteChangesAnswer;
  assert.deepEqual([history.left, history.changes.map(({ id, note: changed, kind, by, before, after }) => [id, changed, kind, by.kind, before, after])], [0, [[4, 2, "removed", "user", "SECRET <b>", null], [3, 2, "restored", "user", "SECRET <b>", null], [2, 2, "removed", "user", "SECRET <b>", null], [1, 1, "removed", "user", "SECRET <b>", null]]]);
  assert.deepEqual([((await (await ask("/api/notes/1/changes?before=2")).json()) as NoteChangesAnswer).changes.length, await outcome("1/changes?before=x"), await outcome("9/changes")], [1, "400 invalid_place", "404 project_not_found"]);
  const empty = (await (await ask("/api/notes/1")).json()) as NoteListAnswer;
  assert.deepEqual(empty, { notes: [], left: 0 });
  await until(() => server.states.at(-1)?.notes === "2:0:4");
  assert.ok(!JSON.stringify(server.states).includes("SECRET") && !server.log().includes("SECRET"));
});

const change = (id: number): NoteChangeView => ({ id, note: 4, kind: "edited", by: { kind: "user" }, before: "old", after: "new", atMilliseconds: 1 });

test("the changes come in parts, the newest first, and each one says who did it", async () => {
  const asked: string[] = [];
  const lists: PartList<NoteChangeView>[] = [];
  const answers = [{ changes: [change(9), change(8)], left: 1 }, { changes: [change(7)], left: 0 }];
  const list = createChangeList(noteRequests(async (path) => {
    asked.push(path);
    return Response.json(answers[asked.length - 1]);
  }, 1), (next) => lists.push(next));
  await list.refresh();
  await list.more();
  assert.deepEqual(asked, ["/api/notes/1/changes", "/api/notes/1/changes?before=8"]);
  assert.deepEqual([lists.at(-1)?.items.map(({ id }) => id), lists.at(-1)?.left], [[9, 8, 7], 0]);
  const biscuit = { kind: "bot", name: "biscuit", isRemoved: true } as const;
  assert.deepEqual([changeTitle(change(9)), changeTitle({ ...change(8), kind: "removed", by: { ...biscuit, isRemoved: false } }), changeTitle({ ...change(7), kind: "restored", by: biscuit })], ["You edited note 4", "biscuit removed note 4", "biscuit (removed) brought back note 4"]);
});

const line = (id: number, number: number, kind: NoteChangeView["kind"]): NoteChangeView => ({ ...change(id), note: number, kind, after: null });

test("only the newest removal of a note that is out of the list can be undone", () => {
  assert.deepEqual([...removalsToUndo([line(7, 1, "removed"), line(6, 2, "restored"), line(5, 1, "restored"), line(4, 2, "removed"), line(3, 1, "removed"), line(2, 3, "edited"), line(1, 4, "removed")])].toSorted(), [1, 7]);
  assert.equal(alreadyText(5), "Note 5 already says this, so nothing was changed.");
});

test("a note that became a decision says its new number, and has nothing to bring back", () => {
  const decided: NoteChangeView = { ...line(2, 2, "removed"), by: { kind: "user" }, decidedAs: 5 };
  assert.equal(changeTitle(decided), "You made note 2 a decision. It is note 5 now.");
  assert.deepEqual([...removalsToUndo([line(3, 5, "removed"), decided])], [3]);
});

test("a note is brought back by its number, and a refusal keeps the text of the server", async () => {
  const asked: unknown[] = [];
  const answers = [Response.json({ kind: "restored", note: 3 }), Response.json({ error: { code: "note_not_found", message: "This note doesn't exist." } }, { status: 404 })];
  const { restore } = noteRequests(async (path, body) => {
    asked.push([path, body]);
    return answers.shift() ?? assert.fail();
  }, 1);
  assert.deepEqual([await restore(3), await restore(3)], [{ kind: "done", answer: { kind: "restored", note: 3 } }, { kind: "refused", message: "This note doesn't exist." }]);
  assert.deepEqual(asked, [["/api/notes/1/3/restore", {}], ["/api/notes/1/3/restore", {}]]);
});
