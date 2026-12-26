import assert from "node:assert/strict";
import test from "node:test";
import type { ConversationEntry } from "../contract/conversation.ts";
import type { CardMessage } from "../contract/work.ts";
import { cardName, cardSign, startedLabel, startedText } from "../web/conversation/of-card.ts";
import { signLabel } from "../web/conversation/signs.ts";
import { shownOf } from "../web/conversation/text.ts";

const card: CardMessage = { run: 1, project: 1, number: 415, title: "Paint the button", isRemoved: false, part: "card", startedBy: { kind: "user" } };
const says = (changes: Partial<CardMessage> = {}, state: Parameters<typeof cardSign>[2] = "finished") => signLabel(cardSign({ ...card, ...changes }, "ORC", state));
const message = (changes: object): ConversationEntry => ({ kind: "message", id: "a", atMilliseconds: 1, text: "<card key=\"ORC-415\">", cutFrom: null, author: { kind: "user" }, message: 1, quote: null, delivery: 7, state: "finished", ...changes });

const byBot = { kind: "bot", bot: 2, name: "maple" } as const;

test("a started card says who started it, with the key in its name", () => {
  const said = ([{ kind: "user" }, byBot, { kind: "app" }] as const).map((startedBy) => [startedText({ ...card, startedBy }), startedLabel({ ...card, startedBy }, "ORC", "14:52")]);
  assert.deepEqual(said, [
    ["You started it", "Card ORC-415, started by you at 14:52"],
    ["maple started it", "Card ORC-415, started by maple at 14:52"],
    ["Started again by the app", "Card ORC-415, started again by the app at 14:52"],
  ]);
  assert.equal(cardName({ ...card, isRemoved: true }, "ORC"), "ORC-415 (removed): Paint the button");
});

test("the text that asks for a result and the failed Check are one line, with how the message ended", () => {
  assert.deepEqual([says({ part: "reminder" }), says({ part: "check" }), says({ part: "check", isRemoved: true })], ["The app asked for the result of ORC-415", "The Check of ORC-415 failed", "The Check of ORC-415 (removed) failed"]);
  assert.deepEqual([says({ part: "reminder" }, "interrupted"), says({ part: "reminder" }, "waiting")], ["The app asked for the result of ORC-415, Interrupted", "The app asked for the result of ORC-415, Waiting"]);
});

test("only the field of the server makes a card or a line, and the whole text stays in it", () => {
  const [started, line, written] = shownOf([message({ ofCard: card, state: "interrupted" }), message({ id: "b", ofCard: { ...card, part: "check" } }), message({ id: "c" })], "maple", 1, "ORC");
  assert.deepEqual([started, line, written].map((one) => [one?.kind, one && "text" in one && one.text]), [["started", "<card key=\"ORC-415\">"], ["ofCard", "<card key=\"ORC-415\">"], ["said", "<card key=\"ORC-415\">"]]);
  assert.deepEqual(started?.kind === "started" && [started.delivery, started.states], [7, ["Interrupted"]]);
});
