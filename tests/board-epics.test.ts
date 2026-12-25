import assert from "node:assert/strict";
import test from "node:test";
import type { EpicView } from "../contract/board.ts";
import { byName, createEpicsModel, progress, removalText } from "../web/board/epics.ts";
import type { Sent } from "../web/board/requests.ts";

const epic = (id: number, name: string, cardCount = 0, doneCount = 0): EpicView => ({ id, name, cardCount, doneCount });
const refused = (code: string, message = "no"): Sent<never> => ({ kind: "refused", code, message });
const done: Sent<never> = { kind: "done", answer: null as never };

function world() {
  const calls: unknown[][] = [];
  let answer: Sent<never> = done;
  let epics = [epic(1, "Invoices", 3, 1), epic(2, "Help")];
  let arriving = epics;
  let identifiers = 0;
  const request = (kind: string) => async (...given: unknown[]) => {
    calls.push([kind, ...given]);
    return answer;
  };
  const model = createEpicsModel({
    project: 7,
    requests: { createEpic: request("create"), renameEpic: request("rename"), removeEpic: request("remove") },
    epics: () => epics,
    refresh: async () => void (epics = arriving),
    newIdentifier: () => `id${(identifiers += 1)}`,
    box: (value) => ({ value }),
  });
  const arrive = (next: EpicView[]) => {
    epics = next;
    arriving = next;
  };
  return { model, calls, arrive, willArrive: (next: EpicView[]) => void (arriving = next), willAnswer: (next: Sent<never>) => void (answer = next) };
}

test("the epics are in the order of their names, and say how many cards are done", () => {
  assert.deepEqual(byName([epic(1, "invoices"), epic(2, "Help"), epic(3, "Émile"), epic(4, "Zoo")]).map(({ id }) => id), [3, 2, 1, 4]);
  assert.deepEqual([progress(epic(1, "a", 3, 1)), progress(epic(1, "a"))], ["1 of 3 done", "No cards"]);
  assert.deepEqual([3, 1, 0].map((count) => removalText(epic(1, "a", count))), ["3 cards leave it. They stay on the board.", "1 card leaves it. It stays on the board.", "It has no cards."]);
});

test("a name that wasn't accepted stays, and is sent again with the same identifier only if it is the same", async () => {
  const { model, calls, willAnswer } = world();
  model.name.value = "Invoices";
  willAnswer(refused("epic_name_taken", "This project already has an epic with this name."));
  await model.create();
  assert.deepEqual([model.name.value, model.problem.value, model.isSending.value], ["Invoices", "This project already has an epic with this name.", false]);
  willAnswer({ kind: "noAnswer" });
  await model.create();
  assert.match(model.problem.value, /didn't answer/);
  model.name.value = "Bills";
  willAnswer(done);
  await model.create();
  assert.deepEqual([model.name.value, model.problem.value], ["", ""]);
  model.name.value = "Bills";
  await model.create();
  assert.deepEqual(calls.map(([, , body]) => body), [{ name: "Invoices", id: "id1" }, { name: "Invoices", id: "id1" }, { name: "Bills", id: "id2" }, { name: "Bills", id: "id3" }]);
});

test("a second request waits for the answer of the first", async () => {
  const { model, calls } = world();
  model.name.value = "Bills";
  const first = model.create();
  assert.equal(model.isSending.value, true);
  await model.create();
  await first;
  assert.equal(calls.length, 1);
});

test("a rename closes when it is saved, and stays open with its text when it is refused", async () => {
  const { model, calls, willAnswer } = world();
  model.startRename(epic(2, "Help"));
  model.writeRename("Invoices");
  willAnswer(refused("epic_name_taken", "taken"));
  await model.rename();
  assert.deepEqual([model.renaming.value, model.problem.value], [{ id: 2, name: "Invoices" }, "taken"]);
  willAnswer(done);
  model.writeRename("Help pages");
  const saving = model.rename();
  model.cancelRename();
  assert.notEqual(model.renaming.value, null);
  await saving;
  assert.deepEqual([model.renaming.value, model.problem.value, calls.at(-1)], [null, "", ["rename", 7, 2, { name: "Help pages" }]]);
});

test("a canceled rename takes its problem away", async () => {
  const { model, willAnswer } = world();
  model.startRename(epic(2, "Help"));
  willAnswer(refused("text_refused"));
  await model.rename();
  model.cancelRename();
  assert.deepEqual([model.renaming.value, model.problem.value], [null, ""]);
});

test("an epic that a bot removed closes its rename and its question, and one that stays closes nothing", () => {
  const { model, arrive } = world();
  assert.equal(model.follow(), false);
  model.startRename(epic(2, "Help"));
  assert.equal(model.follow(), false);
  arrive([epic(1, "Invoices", 3, 1)]);
  assert.deepEqual([model.follow(), model.renaming.value, model.problem.value], [true, null, "This epic was already removed."]);
  model.askRemoval(epic(1, "Invoices", 3, 1));
  assert.equal(model.problem.value, "");
  arrive([]);
  assert.deepEqual([model.follow(), model.removing.value, model.problem.value], [true, null, "This epic was already removed."]);
});

test("the server says that the epic was already removed", async () => {
  const { model, willAnswer } = world();
  willAnswer(refused("epic_not_found", "other words"));
  model.askRemoval(epic(1, "Invoices"));
  await model.remove();
  assert.deepEqual([model.removing.value, model.problem.value], [null, "This epic was already removed."]);
});

test("the removal that the user asked isn't told as the one of another", async () => {
  const { model, calls, arrive } = world();
  model.askRemoval(epic(1, "Invoices"));
  const removing = model.remove();
  arrive([epic(2, "Help")]);
  assert.equal(model.follow(), false);
  await removing;
  assert.deepEqual([model.removing.value, model.problem.value, calls], [null, "", [["remove", 7, 1]]]);
});

test("a removal without an answer keeps the question, unless the list shows that the epic is gone", async () => {
  const { model, willAnswer, willArrive } = world();
  willAnswer({ kind: "noAnswer" });
  model.askRemoval(epic(1, "Invoices"));
  await model.remove();
  assert.match(model.problem.value, /didn't answer/);
  assert.notEqual(model.removing.value, null);
  willArrive([]);
  await model.remove();
  assert.deepEqual([model.removing.value, model.problem.value], [null, "This epic was already removed."]);
});
