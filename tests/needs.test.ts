import assert from "node:assert/strict";
import test from "node:test";
import type { Place, ShownLine } from "../web/inbox/lines.ts";
import { destinationOf, faceOf, isIn, isNextKey, markOf, type Need, nextOf, picturesOf, reasonOf, steadyNeeds, waitText, wholeName } from "../web/inbox/needs.ts";

const chat = (bot: number): Place => ({ kind: "conversation", bot, target: null });
const terminal: Place = { kind: "terminal", address: "t1" };
const card: Place = { kind: "card", project: 1, number: 5 };
const room: Place = { kind: "room", room: 7, message: 41 };
const need = (key: string, bot: number, place: Place | null = chat(bot), changes: Partial<ShownLine> = {}): Need => ({
  key,
  bot,
  sinceMilliseconds: 0,
  shown: { key, bot: `bot${bot}`, state: "Asks you", tone: "needsYou", details: "", text: null, notes: [], items: [], actions: [], place, placeText: "", ...changes },
});
const pressed = (changes: object) => ({ key: "j", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, isComposing: false, ...changes });
const ofBot = (id: number) => ({ kind: "bot", id }) as const;

test("a line is in the open conversation when it leads there or to the terminal of its bot, and never when it leads to a card", () => {
  const places = [chat(1), terminal, null, card, room];
  assert.deepEqual(places.map((place) => isIn(need("a", 1, place), ofBot(1))), [true, true, true, false, false]);
  assert.deepEqual(places.map((place) => isIn(need("a", 1, place), { kind: "room", id: 7 })), [false, false, false, false, true]);
  assert.deepEqual([isIn(need("a", 1), ofBot(2)), isIn(need("a", 1, room), { kind: "room", id: 8 }), isIn(need("a", 1), null)], [false, false, false]);
});

test("a line of a thread is in that thread, and not in its room or in another thread", () => {
  const inThread: Place = { kind: "room", room: 7, thread: 40, message: 41 };
  const open = [{}, { thread: null }, { thread: 40 }, { thread: 30 }].map((thread) => ({ kind: "room", id: 7, ...thread }) as const);
  assert.deepEqual(open.map((one) => isIn(need("a", 1, inThread), one)), [false, false, true, false]);
  assert.deepEqual(open.map((one) => isIn(need("a", 1, room), one)), [true, true, false, false]);
});

test("a line about a terminal opens the conversation of its bot, and a place that left opens the Inbox", () => {
  const exists = { bots: [{ id: 1 }], rooms: [{ id: 7 }] };
  const of = (one: Need, known = exists, isOpen = true) => destinationOf(one, known, () => isOpen);
  assert.deepEqual(of(need("a", 1, terminal)), { kind: "conversation", bot: 1, isToTerminal: true });
  assert.deepEqual([of(need("a", 1, terminal), exists, false), of(need("a", 1, null))], Array.from({ length: 2 }, () => ({ kind: "conversation", bot: 1, isToTerminal: false })));
  assert.deepEqual([of(need("a", 1)), of(need("a", 1, room)), of(need("a", 9, card))], [chat(1), room, card].map((place) => ({ kind: "place", place })));
  assert.deepEqual([of(need("a", 9, terminal)), of(need("a", 1, room), { ...exists, rooms: [] })], [{ kind: "inbox" }, { kind: "inbox" }]);
});

test("the next one follows the order, skips the open conversation, turns at the end and goes on from the place of one that left", () => {
  const needs = [need("a", 1), need("b", 2), need("c", 3)];
  const next = (open: number, last: { readonly key: string; readonly at: number } | null, from = needs) => nextOf(from, (one) => isIn(one, ofBot(open)), last)?.key;
  assert.deepEqual([next(9, null), next(1, null), next(2, { key: "b", at: 1 }), next(3, { key: "c", at: 2 }), next(3, { key: "b", at: 1 })], ["a", "b", "c", "a", "a"]);
  assert.equal(next(9, { key: "gone", at: 1 }), "b");
  assert.equal(next(9, { key: "gone", at: 3 }), "a");
  assert.equal(next(1, { key: "a", at: 0 }, [need("a", 1)]), "a");
  assert.equal(next(1, null, []), undefined);
});

test("a new line waits while the pointer is there, and one that was solved leaves at once", () => {
  const needs = [need("new", 1), need("b", 2)];
  assert.deepEqual(steadyNeeds(needs, new Set(["b", "solved"])).map(({ key }) => key), ["b"]);
  assert.equal(steadyNeeds(needs, null), needs);
});

test("the texts say how many wait, who it is and why", () => {
  assert.deepEqual([waitText(3, false), waitText(3, true), waitText(1, true)], [" wait for you", " more wait for you", " more waits for you"]);
  assert.equal(wholeName(need("a", 1, null, { state: "Turned off by the app", notes: ["Its terminal was closed.", "x"] })), "bot1: Turned off by the app. Its terminal was closed.");
  assert.equal(wholeName(need("a", 1)), "bot1: Asks you");
  assert.equal(reasonOf(need("a", 1, null, { text: "Which one?", notes: ["x"] })), "Which one?");
  assert.deepEqual((["needsYou", "error", "review"] as const).map((tone) => markOf(need("a", 1, null, { tone }))), ["asks", "problem", null]);
});

test("the pictures are of up to three bots, each at its first line", () => {
  const needs = [need("a", 1), need("b", 1), need("c", 2), need("d", 3), need("e", 4)];
  assert.deepEqual(picturesOf(needs).map(({ key }) => key), ["a", "c", "d"]);
});

test("a bot that another one turned off sleeps in the line, unless another line of it asks something", () => {
  const review = need("a", 1, chat(1), { tone: "review" });
  assert.deepEqual([faceOf(review), faceOf({ ...review, isOff: true }), faceOf({ ...need("b", 1), isOff: true })], ["awake", "off", "asks"]);
});

test("the shortcut is Command and J on a Mac, also in a terminal, and Control and J on the others, outside one", () => {
  const mac = { isApple: true, isInTerminal: true };
  const other = { isApple: false, isInTerminal: false };
  assert.deepEqual([isNextKey(pressed({ metaKey: true }), mac), isNextKey(pressed({ ctrlKey: true }), mac)], [true, false]);
  assert.deepEqual([isNextKey(pressed({ ctrlKey: true }), other), isNextKey(pressed({ ctrlKey: true }), { ...other, isInTerminal: true }), isNextKey(pressed({ metaKey: true }), other)], [true, false, false]);
  assert.deepEqual([{ shiftKey: true }, { altKey: true }, { isComposing: true }, { key: "k" }].map((changes) => isNextKey(pressed({ ctrlKey: true, ...changes }), other)), [false, false, false, false]);
});
