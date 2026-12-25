import assert from "node:assert/strict";
import test from "node:test";
import type { WaitedCardView } from "../contract/board.ts";
import { hasMoved, listedKeys, namesCard, nextStartTexts, waitedByText, waitedStateText, waitRefusal, wantedCard } from "../web/board/wait-list.ts";
import { waitText, withoutText } from "../web/board/wait-text.ts";

const lines = [{ number: 1, title: "Paint the wall", place: "todo" }, { number: 2, title: "Same", place: "todo" }, { number: 3, title: "same", place: "done" }, { number: 4, title: "12", place: "todo" }, { number: 5, title: "Mine", place: "todo" }] as const;
const base = { title: "a", version: 1, startsIfRemoved: false } as const;
const missing = (number: number, startsIfRemoved = false): WaitedCardView => ({ ...base, number, state: "missing", place: "todo", startsIfRemoved });
const removed = (number: number, startsIfRemoved = false): WaitedCardView => ({ ...base, number, state: "removed", startsIfRemoved });
const toConfirm = (number: number, startsIfConfirmed: readonly number[], startsIfRemoved = false): WaitedCardView => ({ ...base, number, state: "toConfirm", doneBy: 1, startsIfConfirmed, startsIfRemoved });
const names = (bot: number) => (bot === 1 ? "maple" : "a removed bot");

const wanted = (text: string) => wantedCard(text, lines, { prefix: "ONE", number: 5, waitsFor: [{ number: 1 }] });
const next = (...cards: readonly WaitedCardView[]) => nextStartTexts(cards, 9, "ONE");

test("a card is found by its key or its whole title, also one that isn't in the list that was read", () => {
  assert.deepEqual(["one-2", " 2 ", "ONE-90", "12", "ONE-12"].map(wanted), [2, 2, 90, 4, 12].map((number) => ({ kind: "card", number })));
  assert.deepEqual(wanted("SAME"), { kind: "several" });
  const itself = "A card can't wait for itself.";
  const already = "This card already waits for ONE-1.";
  const notFound = "No card of this project has this key or title.";
  assert.deepEqual(["ONE-5", "mine", "ONE-1", "paint the wall", "Paint", "TWO-2", "ONE-0", `ONE-${"9".repeat(20)}`].map(wanted), [itself, itself, already, already, notFound, notFound, notFound, notFound].map((problem) => ({ kind: "refused", problem })));
});

test("a key or a whole title stands for its card, also for one that can't be added", () => {
  assert.deepEqual(["one-1", "ONE-5", "ONE-90", "1", "paint the wall", "SAME", "paint", "ONE-"].map((text) => namesCard(wanted(text))), [true, true, true, true, true, false, false, false]);
});

test("the lines moved when a card left or changed its state, and not when one entered at the end", () => {
  const [one, two, three] = [missing(1), missing(2), missing(3)];
  assert.deepEqual([[one, two, three], [two], [one], [one, { ...two, state: "done" as const }], [one, two]].map((after) => hasMoved([one, two], after)), [false, true, true, true, false]);
});

test("a refusal of the server names the card that was wanted, and an unknown one keeps the words of the server", () => {
  assert.equal(waitRefusal("wait_circle", "ONE-2"), "ONE-2 already waits for this card, directly or through others. Neither would start.");
  assert.equal(waitRefusal("wait_already_there", "ONE-2"), "This card already waits for ONE-2.");
  assert.equal(waitRefusal("wait_too_many", "ONE-2"), "A card can wait for at most 20 others.");
  assert.deepEqual([waitRefusal("card_not_found", "ONE-2"), waitRefusal("toString", "ONE-2")], [undefined, undefined]);
});

test("the section says before the click what starts at once, also the other cards", () => {
  assert.deepEqual(next(missing(4), missing(5)), []);
  assert.deepEqual(next(missing(4, true)), ["This card starts at once if you remove ONE-4."]);
  assert.deepEqual(next(removed(4, true)), ["This card starts at once if you take ONE-4 out of this list."]);
  assert.deepEqual(next(toConfirm(2, [9], true)), ["This card starts at once if you confirm or remove ONE-2."]);
  assert.deepEqual(next(toConfirm(2, [9, 7], true)), ["This card starts at once if you confirm or remove ONE-2. If you confirm it, ONE-7 also starts."]);
  assert.deepEqual(next(toConfirm(2, [7, 8]), missing(4)), ["ONE-7 and ONE-8 start at once if you confirm ONE-2."]);
});

test("a long list of keys is cut, and one card is told from several", () => {
  assert.deepEqual([[2], [2, 5], [2, 5, 7], [2, 5, 7, 8, 9]].map((numbers) => listedKeys(numbers, "ONE")), ["ONE-2", "ONE-2 and ONE-5", "ONE-2, ONE-5 and ONE-7", "ONE-2, ONE-5, ONE-7 and 2 more"]);
  assert.deepEqual([0, 1, 3].map(waitedByText), [null, "1 card waits for it, and will need you.", "3 cards wait for it, and will need you."]);
});

test("a removed card says what its button does, and what is still missing", () => {
  assert.deepEqual([withoutText(removed(4, true), 1, "ONE"), withoutText(removed(4), 1, "ONE"), withoutText(removed(4), 2, "ONE")], ["Start without it", "Go on without it", "Go on without ONE-4"]);
  const work = { run: 1, delivery: null, bot: { id: 1, name: "maple", isRemoved: false }, kind: "waitedCardRemoved", removed: [{ number: 4, title: "a" }, { number: 5, title: "a" }], changedAfterStart: false } as const;
  const shown = waitText({ work, waitsFor: [removed(4), removed(5), missing(6), toConfirm(7, [])], nowMilliseconds: 1 }, "ONE");
  assert.deepEqual(shown?.notes, ["ONE-4 and ONE-5 were removed before they were done. It still waits for 2 cards."]);
  assert.deepEqual([toConfirm(2, []), { ...toConfirm(2, []), doneBy: 8 } as WaitedCardView].map((card) => waitedStateText(card, names)), ["maple moved it to Done", "A removed bot moved it to Done"]);
});
