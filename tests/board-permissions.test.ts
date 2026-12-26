import assert from "node:assert/strict";
import test from "node:test";
import type { BotPermissionsAnswer } from "../contract/board.ts";
import { removalNote, startedByText, starterPoints, startsLines, takenBackText, takenBackUnseenText } from "../web/board/permissions.ts";
import { changeText } from "../web/board/text.ts";

const now = new Date(2026, 4, 6, 13, 30).getTime();
const starts = (changes: Partial<BotPermissionsAnswer["starts"]> = {}): BotPermissionsAnswer["starts"] => ({ open: 2, mostOpen: 8, inADay: 5, mostInADay: 40, nextStartAtMilliseconds: null, waiting: 0, running: 0, ...changes });
const lines = (changes: Partial<BotPermissionsAnswer["starts"]>) => startsLines(starts(changes), now).map(({ text, isFull }) => [text.replaceAll("\u00a0", " "), isFull]);
const names = (id: number) => ["", "ant", "bay"][id] ?? "a removed bot";
const note = (isStarter: boolean, waiting: number) => removalNote({ kind: "done", answer: { isManager: false, isStarter, isOperator: false, isOrganizer: false, isModelChanger: false, isRecorder: false, lastOrder: null, starts: starts({ waiting }) } });

test("the profile says how much of each limit is used, and when the bot can start again", () => {
  const next = new Date(2026, 4, 6, 15, 40).getTime();
  assert.deepEqual(lines({}), [["2 of 8 open cards, and 5 of 40 starts in 24 hours.", false]]);
  assert.deepEqual(lines({ open: 8 }), [["8 of 8 open cards. It can start another when one of them ends.", true]]);
  assert.deepEqual(lines({ inADay: 40, nextStartAtMilliseconds: next }), [["40 of 40 starts in 24 hours. It can start another at 15:40.", true]]);
  assert.deepEqual(lines({ inADay: 40, nextStartAtMilliseconds: next + 86_400_000 }), [["40 of 40 starts in 24 hours. It can start another at 15:40 on May 7.", true]]);
  assert.deepEqual(lines({ open: 8, inADay: 40, nextStartAtMilliseconds: next }).map(([, isFull]) => isFull), [true, true]);
  assert.equal(starterPoints(starts({ mostOpen: 3, mostInADay: 4 }))[1], "Up to 3 open cards at the same time, and 4 starts in 24 hours.");
});

test("taking the permission back says what was cancelled and what goes on", () => {
  assert.equal(takenBackText({ cancelled: 2, goesOn: 1 }), "Taken back. 2 cards that waited were cancelled. 1 card that runs goes on.");
  assert.equal(takenBackText({ cancelled: 1, goesOn: 0 }), "Taken back. 1 card that waited was cancelled.");
  assert.equal(takenBackText({ cancelled: 0, goesOn: 2 }), "Taken back. 2 cards that run go on.");
  assert.equal(takenBackText({ cancelled: 0, goesOn: 0 }), "Taken back.");
  assert.equal(takenBackUnseenText(starts({ running: 1 })), "Taken back. If cards waited, they were cancelled. 1 card that runs goes on.");
});

test("the question that removes a bot says which starts end, also when nobody knows", () => {
  assert.deepEqual([note(true, 0), note(false, 2)], [null, null]);
  assert.deepEqual([note(true, 1), note(true, 2)], ["1 card that it started and still waits will be cancelled.", "2 cards that it started and still wait will be cancelled."]);
  assert.equal(removalNote({ kind: "noAnswer" }), "If cards that it started still wait, they will be cancelled.");
});

test("a card says which bot started it, and nothing when the user did", () => {
  const bot = { id: 1 };
  assert.deepEqual([startedByText({ bot }), startedByText({ bot, startedBy: { id: 1, name: "ant" } }), startedByText({ bot, startedBy: { id: 2, name: "bay" } })], [null, "Started by itself.", "Started by bay."]);
  const change = { id: 1, source: "run", author: { kind: "app" }, field: "run", previous: null, value: "failed", reason: null, createdAtMilliseconds: 1, runBot: 1 } as const;
  assert.deepEqual([changeText(change, names), changeText({ ...change, startedBy: 2 }, names), changeText({ ...change, startedBy: 9 }, names)], ["The run of ant failed", "The run of ant failed · Started by bay", "The run of ant failed · Started by a removed bot"]);
});
