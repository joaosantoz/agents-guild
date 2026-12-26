import assert from "node:assert/strict";
import test from "node:test";
import type { ConversationEntry } from "../contract/conversation.ts";
import type { CardMessage } from "../contract/work.ts";
import { cardName, cardSign } from "../web/conversation/card-sign.ts";
import { signLabel } from "../web/conversation/signs.ts";
import { shownOf } from "../web/conversation/text.ts";

const card: CardMessage = { project: 1, number: 415, title: "Paint the button", isRemoved: false, part: "card", startedBy: { kind: "user" } };
const says = (changes: Partial<CardMessage> = {}, state: Parameters<typeof cardSign>[2] = "finished") => signLabel(cardSign({ ...card, ...changes }, "ORC", state));
const message = (changes: object): ConversationEntry => ({ kind: "message", id: "a", atMilliseconds: 1, text: "<card key=\"ORC-415\">", cutFrom: null, author: { kind: "user" }, message: 1, quote: null, delivery: 7, state: "finished", ...changes });

test("the line of a card says who started it, or what the app asked", () => {
  assert.deepEqual(
    [says(), says({ startedBy: { kind: "bot", bot: 2, name: "maple" } }), says({ startedBy: { kind: "app" } }), says({ part: "reminder" }), says({ part: "check" })],
    ["You started ORC-415: Paint the button", "maple started ORC-415: Paint the button", "ORC-415 started again: Paint the button", "The app asked for the result of ORC-415", "The Check of ORC-415 failed"],
  );
});

test("the line of a card says that the card was removed, and how its message ended", () => {
  assert.deepEqual([says({ isRemoved: true }), says({ isRemoved: true, part: "reminder" })], ["You started ORC-415 (removed): Paint the button", "The app asked for the result of ORC-415 (removed)"]);
  assert.deepEqual([says({}, "interrupted"), says({}, "waiting")], ["You started ORC-415: Paint the button, Interrupted", "You started ORC-415: Paint the button, Waiting"]);
  assert.equal(cardName({ ...card, isRemoved: true }, "ORC"), "ORC-415 (removed): Paint the button");
});

test("only the field of the server makes a line of a card, and the whole text stays in it", () => {
  const [ofCard, written] = shownOf([message({ ofCard: card }), message({ id: "b" })], "maple", 1, "ORC");
  assert.deepEqual([ofCard?.kind, ofCard && "text" in ofCard && ofCard.text, ofCard && "delivery" in ofCard && ofCard.delivery], ["ofCard", "<card key=\"ORC-415\">", 7]);
  assert.deepEqual([written?.kind, written && "text" in written && written.text], ["said", "<card key=\"ORC-415\">"]);
});
