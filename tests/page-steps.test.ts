import assert from "node:assert/strict";
import test from "node:test";
import { hashOf, spotOf } from "../web/address/spot.ts";
import { createSteps } from "../web/address/steps.ts";
import { memory } from "./memory-storage.ts";

type Entry = { readonly state: unknown; readonly hash: string };

const put = (state: unknown, url: string): Entry => ({ state: structuredClone(state), hash: url.replace(/^\//, "") });

// A browser with one tab. As in a real one, going to another step ends after the call.
function browser(...first: readonly Entry[]) {
  let entries: readonly Entry[] = first.length ? first : [{ state: null, hash: "" }];
  let at = entries.length - 1;
  let arriving = 0;
  const storage = memory();
  const page = { hash: "#bot/1", isCovered: false, canUncover: true, missing: "" };
  const place = { get hash() { return entries[at]?.hash ?? ""; }, pathname: "/" };
  const history = {
    get state() { return entries[at]?.state; },
    pushState: (state: unknown, _: string, url: string) => {
      entries = [...entries.slice(0, at + 1), put(state, url)];
      at += 1;
    },
    replaceState: (state: unknown, _: string, url: string) => void (entries = entries.with(at, put(state, url))),
    go: (steps: number) => void (arriving = steps),
  };
  const uncover = (): boolean => {
    if (page.canUncover) page.isCovered = false;
    return page.canUncover;
  };
  const start = () => createSteps({ history, place, storage, shown: () => page, uncover, open: (hash) => void (page.hash = hash === page.missing ? page.hash : hash) });
  let steps = start();
  const settle = (): void => {
    while (arriving) {
      at += arriving;
      arriving = 0;
      steps.arrive(history.state);
    }
  };
  const show = (hash: string, isCovered = false): void => {
    Object.assign(page, { hash, isCovered });
    steps.follow();
    settle();
  };
  return {
    page, show,
    begin: () => { steps.begin(); settle(); },
    reload: () => { page.isCovered = false; steps = start(); steps.begin(); settle(); },
    byServer: (hash: string) => { steps.followServer(); show(hash); },
    go: (by: number) => { arriving = by; settle(); steps.follow(); settle(); },
    write: (hash: string) => { entries = [...entries.slice(0, at + 1), { state: null, hash }]; at += 1; steps.arrive(null); settle(); },
    seen: () => ({ hashes: entries.map(({ hash }) => hash), at, shown: page.hash }),
  };
}

test("each place has an address of known words and whole numbers, and it opens the same place", () => {
  for (const hash of ["#bot/3", "#room/2", "#room/2/thread/7", "#inbox", "#others", "#board/1", "#rooms/1", "#notes/1", "#usage/12"]) assert.equal(hashOf(spotOf(hash)), hash);
  for (const hash of ["", "#", "#bot/", "#bot/0", "#bot/-1", "#bot/1.5", "#bot/3/", "#bot/3\n", "#bot/1e3", "#bot/9999999999999999", "#board", "#room/2/thread/", "#inbox/1", "#token=abc", "#token/1", "#bot/3#token=abc", "#<b>"]) assert.deepEqual(spotOf(hash), { kind: "start" }, hash);
});

test("the first place takes the address, a choice makes a step, and what the server changes makes none", () => {
  const tab = browser();
  tab.begin();
  assert.deepEqual(tab.seen(), { hashes: ["#bot/1"], at: 0, shown: "#bot/1" });
  tab.show("#bot/2");
  tab.show("#bot/2");
  tab.byServer("#bot/3");
  tab.show("#inbox");
  assert.deepEqual(tab.seen().hashes, ["#bot/1", "#bot/3", "#inbox"]);
});

test("Back and Forward open the places without a new step", () => {
  const tab = browser();
  tab.begin();
  tab.show("#bot/2");
  tab.show("#board/1");
  tab.go(-1);
  assert.deepEqual(tab.seen(), { hashes: ["#bot/1", "#bot/2", "#board/1"], at: 1, shown: "#bot/2" });
  tab.go(-1);
  tab.go(2);
  assert.deepEqual(tab.seen(), { hashes: ["#bot/1", "#bot/2", "#board/1"], at: 2, shown: "#board/1" });
});

test("Back closes a card and stays in the place, also in the first one", () => {
  const tab = browser();
  tab.begin();
  tab.show("#bot/1", true);
  tab.go(-1);
  assert.deepEqual([tab.page.isCovered, tab.seen().at, tab.seen().shown], [false, 0, "#bot/1"]);
  tab.show("#bot/1", true);
  tab.show("#bot/1");
  assert.equal(tab.seen().at, 0, "a card that was closed leaves no step behind");
  tab.go(1);
  assert.deepEqual([tab.seen().at, tab.page.isCovered], [0, false], "Forward doesn't stop at it");
  tab.show("#bot/1", true);
  tab.show("#bot/2");
  assert.deepEqual(tab.seen(), { hashes: ["#bot/1", "#bot/2"], at: 1, shown: "#bot/2" }, "a place opened from a card takes its step");
});

test("a dialog that waits for the user keeps the page where it is", () => {
  const tab = browser();
  tab.begin();
  tab.show("#bot/2");
  tab.page.canUncover = false;
  tab.go(-1);
  assert.deepEqual([tab.seen().at, tab.seen().shown], [1, "#bot/2"]);
});

test("a reload keeps the place, and leaves the step of a card that was open", () => {
  const tab = browser();
  tab.begin();
  tab.show("#bot/2");
  tab.reload();
  assert.deepEqual(tab.seen(), { hashes: ["#bot/1", "#bot/2"], at: 1, shown: "#bot/2" });
  tab.show("#bot/2", true);
  tab.reload();
  assert.deepEqual([tab.seen().at, tab.seen().shown], [1, "#bot/2"]);
});

test("a place that isn't there anymore takes the address of what opened", () => {
  const tab = browser();
  tab.begin();
  tab.show("#bot/2");
  tab.page.missing = "#bot/1";
  tab.go(-1);
  assert.deepEqual(tab.seen(), { hashes: ["#bot/2", "#bot/2"], at: 0, shown: "#bot/2" });
});

test("an address with a token is never written over before the page reads it", () => {
  const tab = browser();
  tab.begin();
  tab.write("#token=abc");
  assert.deepEqual(tab.seen(), { hashes: ["#bot/1", "#token=abc"], at: 1, shown: "#bot/1" });
});

test("an address that the user writes opens its place", () => {
  const tab = browser();
  tab.begin();
  tab.write("#bot/2");
  tab.go(-1);
  assert.deepEqual(tab.seen(), { hashes: ["#bot/1", "#bot/2"], at: 0, shown: "#bot/1" });
});
