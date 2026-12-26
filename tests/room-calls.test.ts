import assert from "node:assert/strict";
import test from "node:test";
import type { Author } from "../server/core/ports/deliveries.ts";
import type { Member, NewRoomMessage } from "../server/core/ports/rooms.ts";
import { callsOf, depthOfAnswer, refusalOfCallAgain } from "../server/core/team/room-calls.ts";

const members: readonly Member[] = [{ bot: 3, name: "cod" }, { bot: 1, name: "ant" }, { bot: 2, name: "bay" }];
const user: Author = { kind: "user" };
const cod: Author = { kind: "bot", bot: 3 };
const callsIn = (text: string, changes: Partial<NewRoomMessage> = {}) => callsOf({ author: user, text, depth: 0, members, lastWriter: { bot: 2, absence: null }, ...changes });
const calledIn = (text: string, changes: Partial<NewRoomMessage> = {}) => callsIn(text, { author: cod, depth: 1, ...changes }).mentions.filter(({ kind }) => kind === "call").map(({ bot }) => bot);

test("the user calls the bots named, once each, in the order of the text", () => {
  assert.deepEqual(callsIn("@bay and @ant, then @bay again"), { mentions: [{ bot: 2, kind: "call" }, { bot: 1, kind: "call" }], absent: null });
});

test("everyone calls all members in the order of the room, only when the user writes it", () => {
  assert.deepEqual(calledIn("@everyone look", { author: user }), [3, 1, 2]);
  assert.deepEqual(calledIn("@bay first, then @Everyone", { author: user }), [2, 3, 1]);
  assert.deepEqual(callsIn("@everyone look", { author: cod }).mentions, []);
});

test("a message of the user without a name calls the last bot that wrote", () => {
  assert.deepEqual(callsIn("go on"), { mentions: [{ bot: 2, kind: "call" }], absent: null });
  assert.deepEqual(callsIn("go on", { lastWriter: null }), { mentions: [], absent: null });
  assert.deepEqual(callsIn("go on", { lastWriter: { bot: 9, absence: "left" } }), { mentions: [], absent: { bot: 9, because: "left" } });
  assert.deepEqual(callsIn("go on", { lastWriter: { bot: 9, absence: "removed" } }), { mentions: [], absent: { bot: 9, because: "removed" } });
  assert.deepEqual(callsIn("go on", { author: cod }).mentions, []);
});

test("a bot calls the members that it names, and never itself", () => {
  assert.deepEqual(callsIn("@ant, from @cod", { author: cod, depth: 1 }).mentions, [{ bot: 1, kind: "call" }, { bot: 3, kind: "name" }]);
  assert.deepEqual(callsIn("@ant stopped", { author: { kind: "app" } }).mentions, [{ bot: 1, kind: "name" }]);
});

test("two at signs name a bot without calling it, unless it is also called", () => {
  assert.deepEqual(callsIn("what did @@ant say?"), { mentions: [{ bot: 1, kind: "name" }], absent: null });
  assert.deepEqual(callsIn("@@ant and @bay, and @ant").mentions, [{ bot: 2, kind: "call" }, { bot: 1, kind: "call" }]);
});

test("a name in code, a link, an address or a quote calls nobody", () => {
  const texts = [
    "`@ant`", "`` a ` @ant ``", "`one\n@ant`", "```\n@ant\n```", "```sh\n@ant", "~~~\n@ant\n~~~", "~~~\n```\n@ant\n~~~", "- ```\n  @ant\n  ```", "````\n```\n@ant\n````", "> @ant", "  > @ant",
    "[@ant](https://example.com)", "[text](/@ant)", "[@ant][1]", "<x:@ant>", "https://example.com/?q=(@ant)", "www.example.com/?q=(@ant)", "me@ant", "me.@ant", "a/@ant", String.raw`\@ant`, "é@ant",
  ];
  texts.forEach((text) => assert.deepEqual(calledIn(text), [], text));
});

test("a name after code, a link or a quote calls", () => {
  const texts = ["`x` @ant", "```\nx\n```\n@ant", "> x\n@ant", "a ` b\n\n@ant ` c", "[x](/y) @ant", "https://example.com @ant", String.raw`\`@ant ` + "`", "``` x ``` @ant", "one ` two @ant", "`` ` `` @ant `", "[@ant]", "\r\n@ant\r\n"];
  texts.forEach((text) => assert.deepEqual(calledIn(text), [1], text));
});

test("a name in italics or bold with underscores calls, and one that they join to a word doesn't", () => {
  ["_@ant_", "_@ant look_", "_look, @ant_", "__@ant__ look", "___@ant___", "(_@ant_)", "**_@ant_**", "_@ant_.", "_@ant's turn_"].forEach((text) => assert.deepEqual(calledIn(text), [1], text));
  ["me_@ant", "me__@ant", "me._@ant", "a/_@ant", String.raw`\_@ant`, "____@ant", "@ant_b", "@ant__b", "@ant_@b", "@ant_-b", "@ant____", "`_@ant_`"].forEach((text) => assert.deepEqual(calledIn(text), [], text));
  assert.deepEqual(calledIn("_@@ant_"), []);
  assert.deepEqual(calledIn("@ant_ @ant", { members: [...members, { bot: 4, name: "ant_" }] }), [4, 1]);
});

test("a name ends where the word ends, and the longest name wins", () => {
  ["@ant.", "(@ant)", "**@ant**", "@ant, please", "@ant: look", "@ant's", "@ant-", "@ant/"].forEach((text) => assert.deepEqual(calledIn(text), [1], text));
  ["@anthem", "@ant_b", "@ant-b", "@ant/b", "@ant@b", "@anté", "@ zoe", "@zoe"].forEach((text) => assert.deepEqual(calledIn(text), [], text));
  const similar = [...members, { bot: 4, name: "ant.b" }, { bot: 5, name: "ant-b" }];
  assert.deepEqual(calledIn("@ant.b @ant-b", { members: similar }), [4, 5]);
});

test("the exact name wins, and capitals don't matter when only one member fits", () => {
  assert.deepEqual(calledIn("@ANT"), [1]);
  const similar = [{ bot: 1, name: "ant" }, { bot: 2, name: "Ant" }];
  assert.deepEqual(calledIn("@Ant", { members: similar }), [2]);
  assert.deepEqual(calledIn("@ANT", { members: similar }), []);
  assert.deepEqual(calledIn("@Jose\u0301", { members: [{ bot: 7, name: "jos\u00e9" }] }), [7]);
  assert.deepEqual(calledIn("@jos\u00e9", { members: [{ bot: 7, name: "jose\u0301" }] }), [7]);
});

test("two bots that call each other after a message of the user stop at the third answer", () => {
  const depths = [depthOfAnswer([0])];
  depths.push(depthOfAnswer(depths.slice(-1)), depthOfAnswer([2]));
  assert.deepEqual(depths, [1, 2, 3]);
  const kinds = depths.map((depth) => callsIn("@ant", { author: cod, depth }).mentions);
  assert.deepEqual(kinds, [[{ bot: 1, kind: "call" }], [{ bot: 1, kind: "call" }], [{ bot: 1, kind: "over the limit" }]]);
});

test("an answer is one deeper than the greatest depth among its calls", () => assert.equal(depthOfAnswer([0, 2, 1]), 3));

test("call again needs a turn that failed or was interrupted, and no other call open", () => {
  const refusals = (["waiting", "sending", "arrived", "unconfirmed", "finished", "cancelled"] as const).map((state) => refusalOfCallAgain({ state, hasCallsToBring: true, hasOpenCall: false }));
  assert.deepEqual([...new Set(refusals)], ["turnNotFailed"]);
  assert.deepEqual((["failed", "interrupted"] as const).map((state) => refusalOfCallAgain({ state, hasCallsToBring: true, hasOpenCall: false })), [null, null]);
  assert.equal(refusalOfCallAgain({ state: "failed", hasCallsToBring: true, hasOpenCall: true }), "anotherCallOpen");
  assert.equal(refusalOfCallAgain({ state: "failed", hasCallsToBring: false, hasOpenCall: true }), "alreadyCalledAgain");
});

test("a long text with many marks is read in time", () => {
  const start = performance.now();
  ["`a".repeat(200_000), "[".repeat(400_000), "<".repeat(400_000), "a.".repeat(200_000), "@".repeat(400_000), "_".repeat(400_000), "_@ant_ ".repeat(60_000), "- ".repeat(200_000), "@ant ".repeat(80_000)].forEach((text) => callsIn(text));
  assert.ok(performance.now() - start < 5000);
});
