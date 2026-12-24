import assert from "node:assert/strict";
import test from "node:test";
import type { Author } from "../server/core/ports/deliveries.ts";
import type { Member, NewRoomMessage } from "../server/core/ports/rooms.ts";
import { callsOf, depthOfAnswer, refusalOfCallAgain } from "../server/core/team/room-calls.ts";

const members: readonly Member[] = [{ bot: 3, name: "cid" }, { bot: 1, name: "ana" }, { bot: 2, name: "bia" }];
const user: Author = { kind: "user" };
const cid: Author = { kind: "bot", bot: 3 };
const callsIn = (text: string, changes: Partial<NewRoomMessage> = {}) => callsOf({ author: user, text, depth: 0, members, lastWriter: { bot: 2, absence: null }, ...changes });
const calledIn = (text: string, changes: Partial<NewRoomMessage> = {}) => callsIn(text, { author: cid, depth: 1, ...changes }).mentions.filter(({ kind }) => kind === "call").map(({ bot }) => bot);

test("the user calls the bots named, once each, in the order of the text", () => {
  assert.deepEqual(callsIn("@bia and @ana, then @bia again"), { mentions: [{ bot: 2, kind: "call" }, { bot: 1, kind: "call" }], absent: null });
});

test("everyone calls all members in the order of the room, only when the user writes it", () => {
  assert.deepEqual(calledIn("@everyone look", { author: user }), [3, 1, 2]);
  assert.deepEqual(calledIn("@bia first, then @Everyone", { author: user }), [2, 3, 1]);
  assert.deepEqual(callsIn("@everyone look", { author: cid }).mentions, []);
});

test("a message of the user without a name calls the last bot that wrote", () => {
  assert.deepEqual(callsIn("go on"), { mentions: [{ bot: 2, kind: "call" }], absent: null });
  assert.deepEqual(callsIn("go on", { lastWriter: null }), { mentions: [], absent: null });
  assert.deepEqual(callsIn("go on", { lastWriter: { bot: 9, absence: "left" } }), { mentions: [], absent: { bot: 9, because: "left" } });
  assert.deepEqual(callsIn("go on", { lastWriter: { bot: 9, absence: "removed" } }), { mentions: [], absent: { bot: 9, because: "removed" } });
  assert.deepEqual(callsIn("go on", { author: cid }).mentions, []);
});

test("a bot calls the members that it names, and never itself", () => {
  assert.deepEqual(callsIn("@ana, from @cid", { author: cid, depth: 1 }).mentions, [{ bot: 1, kind: "call" }, { bot: 3, kind: "name" }]);
  assert.deepEqual(callsIn("@ana stopped", { author: { kind: "app" } }).mentions, [{ bot: 1, kind: "name" }]);
});

test("two at signs name a bot without calling it, unless it is also called", () => {
  assert.deepEqual(callsIn("what did @@ana say?"), { mentions: [{ bot: 1, kind: "name" }], absent: null });
  assert.deepEqual(callsIn("@@ana and @bia, and @ana").mentions, [{ bot: 2, kind: "call" }, { bot: 1, kind: "call" }]);
});

test("a name in code, a link, an address or a quote calls nobody", () => {
  const texts = [
    "`@ana`", "`` a ` @ana ``", "`one\n@ana`", "```\n@ana\n```", "```sh\n@ana", "~~~\n@ana\n~~~", "~~~\n```\n@ana\n~~~", "- ```\n  @ana\n  ```", "````\n```\n@ana\n````", "> @ana", "  > @ana",
    "[@ana](https://example.com)", "[text](/@ana)", "[@ana][1]", "<x:@ana>", "https://example.com/?q=(@ana)", "www.example.com/?q=(@ana)", "me@ana", "me.@ana", "a/@ana", String.raw`\@ana`, "é@ana",
  ];
  texts.forEach((text) => assert.deepEqual(calledIn(text), [], text));
});

test("a name after code, a link or a quote calls", () => {
  const texts = ["`x` @ana", "```\nx\n```\n@ana", "> x\n@ana", "a ` b\n\n@ana ` c", "[x](/y) @ana", "https://example.com @ana", String.raw`\`@ana ` + "`", "``` x ``` @ana", "one ` two @ana", "`` ` `` @ana `", "[@ana]", "\r\n@ana\r\n"];
  texts.forEach((text) => assert.deepEqual(calledIn(text), [1], text));
});

test("a name ends where the word ends, and the longest name wins", () => {
  ["@ana.", "(@ana)", "**@ana**", "@ana, please", "@ana: look", "@ana's", "@ana-", "@ana/"].forEach((text) => assert.deepEqual(calledIn(text), [1], text));
  ["@anabel", "@ana_b", "@ana-b", "@ana/b", "@ana@b", "@anaé", "@ zoe", "@zoe"].forEach((text) => assert.deepEqual(calledIn(text), [], text));
  const similar = [...members, { bot: 4, name: "ana.b" }, { bot: 5, name: "ana-b" }];
  assert.deepEqual(calledIn("@ana.b @ana-b", { members: similar }), [4, 5]);
});

test("the exact name wins, and capitals don't matter when only one member fits", () => {
  assert.deepEqual(calledIn("@ANA"), [1]);
  const similar = [{ bot: 1, name: "ana" }, { bot: 2, name: "Ana" }];
  assert.deepEqual(calledIn("@Ana", { members: similar }), [2]);
  assert.deepEqual(calledIn("@ANA", { members: similar }), []);
  assert.deepEqual(calledIn("@Jose\u0301", { members: [{ bot: 7, name: "jos\u00e9" }] }), [7]);
  assert.deepEqual(calledIn("@jos\u00e9", { members: [{ bot: 7, name: "jose\u0301" }] }), [7]);
});

test("two bots that call each other after a message of the user stop at the third answer", () => {
  const depths = [depthOfAnswer([0])];
  depths.push(depthOfAnswer(depths.slice(-1)), depthOfAnswer([2]));
  assert.deepEqual(depths, [1, 2, 3]);
  const kinds = depths.map((depth) => callsIn("@ana", { author: cid, depth }).mentions);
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
  ["`a".repeat(200_000), "[".repeat(400_000), "<".repeat(400_000), "a.".repeat(200_000), "@".repeat(400_000), "- ".repeat(200_000), "@ana ".repeat(80_000)].forEach((text) => callsIn(text));
  assert.ok(performance.now() - start < 5000);
});
