import assert from "node:assert/strict";
import test from "node:test";
import type { BotPermissionsAnswer } from "../contract/board.ts";
import { removalNote, startedByText, starterPoints, startsLine, takenBackText, takenBackUnseenText } from "../web/board/permissions.ts";
import { changeText } from "../web/board/text.ts";

const starts = (changes: Partial<BotPermissionsAnswer["starts"]> = {}): BotPermissionsAnswer["starts"] => ({ open: 2, mostOpen: 8, waiting: 0, running: 0, ...changes });
const names = (id: number) => ["", "ant", "bay"][id] ?? "a removed bot";
const note = (isStarter: boolean, waiting: number) => removalNote({ kind: "done", answer: { isManager: false, isStarter, isOperator: false, isOrganizer: false, isModelChanger: false, isRecorder: false, lastOrder: null, starts: starts({ waiting }) } });

test("the profile and the question say only how many cards can be open", () => {
  assert.deepEqual(startsLine(starts()), { text: "2 of 8 open cards.", isFull: false });
  assert.deepEqual(startsLine(starts({ open: 8 })), { text: "8 of 8 open cards. It can start another when one of them ends.", isFull: true });
  assert.deepEqual(starterPoints(starts({ mostOpen: 3 })), ["The approval can be yours, or of another bot that manages the board.", "Up to 3 open cards at the same time."]);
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
