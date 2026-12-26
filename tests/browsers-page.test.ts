import assert from "node:assert/strict";
import { test } from "node:test";
import type { BrowsersView, BrowserView } from "../contract/browsers.ts";
import { createBrowsersModel, noBrowsers } from "../web/browsers/model.ts";
import { browserRequests } from "../web/browsers/requests.ts";
import { activeIn, askBefore, browsersNeed, newBrowsersOf, removedIn, removedText, usedText } from "../web/browsers/text.ts";
import { createEntry } from "../web/entry.ts";
import { botsOf, destinationOf, picturesOf } from "../web/inbox/needs.ts";

const at = (hour: number, minute = 0) => new Date(2026, 11, 26, hour, minute).getTime();
const now = at(16);
const browser = (id: number, changes: Partial<BrowserView> = {}): BrowserView => ({ id, name: `Browser ${id}`, addedAtMilliseconds: at(14, id), lastUsedAtMilliseconds: at(15, id), removedAtMilliseconds: null, isThis: false, isSeen: false, ...changes });
const view = (browsers: readonly BrowserView[], askedBy: BrowsersView["askedBy"] = "browser"): BrowsersView => ({ askedBy, browsers });
const none: ReadonlySet<number> = new Set();
const plain = (text: string) => text.replaceAll("\u00a0", " ");

test("the last used is first, and a removed browser is in its own list, the last removed first", () => {
  const all = view([browser(1), browser(2), browser(3, { removedAtMilliseconds: at(15) }), browser(4, { removedAtMilliseconds: at(15, 30) })]);
  assert.deepEqual([activeIn(all), removedIn(all)].map((some) => some.map(({ id }) => id)), [[2, 1], [4, 3]]);
  assert.equal(plain(usedText(browser(1), now)), "Since 14:01 · Last used at 15:01");
  assert.equal(plain(removedText(browser(3, { removedAtMilliseconds: at(15) }), now)), "Added 14:03 · Removed at 15:00");
});

test("the question before Remove says if this page stops", () => {
  assert.match(askBefore(view([])), /^This page stops too\./);
  assert.equal(askBefore(view([], "address")), "Every remembered browser stops.");
});

test("the Inbox asks once about all the new browsers, and never about this one or one that was answered", () => {
  assert.equal(newBrowsersOf(view([browser(1, { isThis: true }), browser(2, { isSeen: true })]), none, now), null);
  const one = newBrowsersOf(view([browser(1)], "address"), none, now) ?? assert.fail();
  assert.deepEqual([one.title, one.answer, plain(one.rows[0]?.text ?? "")], ["A new browser can open the app", "It was me", "Browser 1, at 14:01. If it wasn't you, remove it."]);
  assert.match(one.note ?? "", /comes back when the server restarts/);
  const several = newBrowsersOf(view([browser(1), browser(3), browser(2, { removedAtMilliseconds: at(15) })]), none, now) ?? assert.fail();
  assert.deepEqual([several.title, several.answer, several.upTo, several.note], ["2 browsers can open the app. Are they all yours?", "They are mine", 3, null]);
  assert.deepEqual(several.rows.map(({ canRemove }) => canRemove), [true, false, true]);
});

test("a browser that added and removed itself is still told, and one that this page removed says that the address changed", () => {
  const gone = view([browser(1, { removedAtMilliseconds: at(14, 52) })]);
  const told = newBrowsersOf(gone, none, now) ?? assert.fail();
  assert.deepEqual([told.title, told.answer, plain(told.rows[0]?.text ?? "")], ["A browser could open the app, and was removed", "Got it", "Browser 1. Added at 14:01, removed at 14:52."]);
  assert.match(newBrowsersOf(gone, new Set([1]), now)?.rows[0]?.text ?? "", /^Removed\. The address changed/);
});

test("the line of the browsers has no picture of a bot, and opens the Inbox", () => {
  const need = browsersNeed(newBrowsersOf(view([browser(1)]), none, now) ?? assert.fail());
  assert.deepEqual([botsOf(need), picturesOf([need])], [[], []]);
  assert.deepEqual(destinationOf(need, { bots: [], rooms: [] }, () => false), { kind: "inbox" });
});

function world(answers: Readonly<Record<string, () => Promise<Response>>>) {
  const asked: string[] = [];
  const kept: string[] = [];
  const entry = createEntry("old", { setItem: (_key, value) => void kept.push(value) }, () => undefined);
  const ask = (path: string, body?: unknown) => {
    asked.push(`${path} ${JSON.stringify(body ?? null)}`);
    return answers[path]?.() ?? Promise.resolve(Response.json(view([browser(1)], "address")));
  };
  const seen = { state: noBrowsers };
  return { asked, kept, entry, seen, model: createBrowsersModel({ requests: browserRequests(ask), entry, onChange: (next) => (seen.state = next) }) };
}

test("two clicks remove once, and the page goes on with the new token before it can be refused", async () => {
  const answer = Promise.withResolvers<Response>();
  const { model, asked, kept, entry, seen } = world({ "/api/browsers/1/remove": () => answer.promise });
  await model.load();
  const clicks = [model.remove(1), model.remove(1)];
  assert.equal(seen.state.doing, 1);
  const order: string[] = [];
  const settled = entry.settled().then(() => order.push(String(entry.token())));
  await new Promise((resolve) => void setImmediate(resolve));
  assert.deepEqual(order, []);
  answer.resolve(Response.json({ token: "new" }));
  assert.deepEqual(await Promise.all(clicks), [true, false]);
  await settled;
  assert.deepEqual([order, kept, seen.state.doing, [...seen.state.removedHere]], [["new"], ["new"], null, [1]]);
  assert.equal(asked.filter((path) => path.includes("remove")).length, 1);
});

test("a lost answer says that it is safe to try again, and keeps the list and the token", async () => {
  const { model, entry, seen } = world({ "/api/browsers/seen": () => Promise.reject(new Error("lost")), "/api/browsers/remove-all": () => Promise.reject(new Error("lost")) });
  await model.load();
  assert.equal(await model.see(1), false);
  assert.deepEqual(seen.state.refused, { doing: "seen", message: "The server didn't answer. It is safe to try again." });
  assert.equal(await model.removeAll(), false);
  assert.deepEqual([seen.state.refused?.doing, seen.state.view?.browsers.length, entry.token(), seen.state.removedHere.size], ["all", 1, "old", 0]);
});
