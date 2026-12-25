import assert from "node:assert/strict";
import test from "node:test";
import { createOpener, openPlaces } from "../web/files/lasting.ts";
import { createPlaces, createTurns, type Found, type Shown, smallSize } from "../web/files/places.ts";
import { smallReader } from "../web/files/requests.ts";
import { sizeText } from "../web/files/texts.ts";
import { readFormatted } from "../web/formatted/blocks.ts";
import { picturesIn } from "../web/formatted/pictures.ts";

const settle = () => new Promise((resolve) => setImmediate(resolve));
const read = (text: string) => picturesIn(readFormatted(text, true) ?? []);
const below = (text: string) => [...read(text).below.values()].map((pictures) => pictures.map(({ file }) => file.path));

test("a picture appears below the first paragraph or item that names it, and once in the message", () => {
  const text = "In **a/1.png** and `2.JPG`, not a/3.svg or a/4.md.\n\n- [the page](a/3.webp)\n- a/1.png and a/5.gif\n\n> a/6.jpeg\n\n```\na/7.png\n```";
  assert.deepEqual(below(text), [["a/1.png", "2.JPG"], ["a/3.webp"], ["a/5.gif"], ["a/6.jpeg"]]);
  assert.deepEqual(read(text).all.map(({ path }) => path), ["a/1.png", "2.JPG", "a/3.webp", "a/5.gif", "a/6.jpeg"]);
});

test("a title and a table only name a picture, which is still one of the message", () => {
  const text = "# a/1.png\n\n| a/2.png |\n|---|\n| a/3.png |\n\nThen a/3.png";
  assert.deepEqual([below(text), read(text).all.length], [[["a/3.png"]], 3]);
});

test("a picture has the words of the bot, or its path", () => {
  const [pictures = []] = read("![the **new** page](a/1.png) and a/2.png").below.values();
  assert.deepEqual(pictures.map(({ alt }) => alt), ["the new page", "a/2.png"]);
});

test("the first 12 different pictures of a message load by themselves", () => {
  const text = Array.from({ length: 14 }, (_, index) => `a/${index}.png a/0.png`).join("\n\n");
  assert.deepEqual([...read(text).below.values()].flat().map(({ loadsItself }) => loadsItself), Array.from({ length: 14 }, (_, index) => index < 12));
});

test("a small picture is whole, and never larger than it is", () => {
  assert.deepEqual(smallSize({ width: 3200, height: 1000 }, true), { width: 320, height: 100 });
  assert.deepEqual(smallSize({ width: 1000, height: 2000 }, true), { width: 100, height: 200 });
  assert.deepEqual(smallSize({ width: 1000, height: 2000 }, false), { width: 70, height: 140 });
  assert.deepEqual(smallSize({ width: 40, height: 20 }, true), { width: 40, height: 20 });
  assert.deepEqual(smallSize({ width: 9000, height: 1 }, false), { width: 224, height: 1 });
});

test("two works at a time, in their order, and one that didn't begin can be given up", async () => {
  const take = createTurns();
  const begun: number[] = [];
  const ends: (() => void)[] = [];
  const giveUps = [0, 1, 2, 3].map((index) => take(() => {
    begun.push(index);
    const { promise, resolve } = Promise.withResolvers<void>();
    ends[index] = resolve;
    return promise;
  }));
  assert.deepEqual(begun, [0, 1]);
  assert.deepEqual([giveUps[0]?.(), giveUps[2]?.()], [false, true]);
  ends[1]?.();
  await settle();
  assert.deepEqual(begun, [0, 1, 3]);
});

type Drawn = { isFree: boolean };

function paragraph(count: number, others = 0) {
  const answers: ((found: Found<Drawn>) => Promise<void>)[][] = Array.from({ length: count }, () => []);
  const timers = new Set<() => void>();
  let shown: Shown<Drawn> = { found: [], isAlone: null };
  let draws = 0;
  const places = createPlaces<Drawn>({
    loads: answers.map((own) => () => {
      const { promise, resolve } = Promise.withResolvers<Found<Drawn>>();
      own.push(async (found) => (resolve(found), void (await settle())));
      return promise;
    }),
    others,
    takeTurn: createTurns(),
    after: (milliseconds, work) => {
      assert.equal(milliseconds, 1000);
      timers.add(work);
      return () => void timers.delete(work);
    },
    show: (next) => {
      shown = next;
      draws += 1;
    },
    free: (drawn) => (drawn.isFree = true),
  });
  return {
    ...places,
    answers,
    timers,
    draws: () => draws,
    later: () => [...timers].forEach((work) => work()),
    kinds: () => shown.found.map((one) => (one?.kind === "picture" ? one.drawn !== null : (one?.kind ?? null))),
    isAlone: () => shown.isAlone,
  };
}

const picture = (): Found<Drawn> & { readonly drawn: Drawn } => ({ kind: "picture", width: 3, height: 2, drawn: { isFree: false } });
const none = (canAskAgain: boolean): Found<Drawn> => ({ kind: "none", canAskAgain });

test("nothing is asked for before the paragraph is near the view", () => {
  const { answers, near } = paragraph(1);
  assert.equal(answers[0]?.length, 0);
  near();
  near();
  assert.equal(answers[0]?.length, 1);
});

test("the places of a paragraph open together when every answer arrived, and a refused one has no place", async () => {
  const { near, answers, draws, kinds, isAlone, timers } = paragraph(2);
  near();
  await answers[0]?.[0]?.(picture());
  assert.equal(draws(), 0);
  await answers[1]?.[0]?.(none(false));
  assert.deepEqual([draws(), kinds(), isAlone(), timers.size], [1, [true, "none"], true, 0]);
});

test("after 1 s the places open with what arrived, and the others don't change the size of the first ones", async () => {
  const { near, answers, kinds, isAlone, later } = paragraph(2);
  near();
  await answers[0]?.[0]?.(picture());
  later();
  assert.deepEqual([kinds(), isAlone()], [[true, null], false]);
  await answers[1]?.[0]?.(none(false));
  assert.deepEqual([kinds(), isAlone()], [[true, "none"], false]);
});

test("a picture beside one that waits for a click isn't alone", async () => {
  const { near, answers, isAlone } = paragraph(1, 1);
  near();
  await answers[0]?.[0]?.(picture());
  assert.equal(isAlone(), false);
});

test("far from the view, a picture leaves the memory, keeps its place, and comes back", async () => {
  const { near, far, answers, kinds } = paragraph(1);
  const first = picture();
  near();
  await answers[0]?.[0]?.(first);
  far();
  assert.deepEqual([kinds(), first.drawn.isFree], [[false], true]);
  near();
  // Without an answer now, the place stays for the next time.
  await answers[0]?.[1]?.(none(true));
  assert.deepEqual(kinds(), [false]);
  near();
  await answers[0]?.[2]?.(picture());
  assert.deepEqual(kinds(), [true]);
});

test("a paragraph that went far gives up what didn't begin, and frees what arrives late", async () => {
  const { near, far, answers, timers, kinds } = paragraph(3);
  const late = picture();
  near();
  far();
  assert.equal(timers.size, 0);
  await answers[0]?.[0]?.(late);
  await answers[1]?.[0]?.(none(false));
  assert.equal(late.drawn.isFree, true);
  assert.equal(answers[2]?.length, 0);
  assert.deepEqual(kinds(), [false, "none", null]);
});

test("a refused picture isn't asked for again, and one without an answer is", async () => {
  const { near, far, answers } = paragraph(2);
  near();
  await answers[0]?.[0]?.(none(false));
  await answers[1]?.[0]?.(none(true));
  far();
  near();
  assert.deepEqual(answers.map(({ length }) => length), [1, 2]);
});

// The view begins at 50, and each place grows 200 when it is drawn.
async function scrolledAfter(tops: readonly number[], toEnd: (() => void) | null): Promise<number> {
  const area = { scrollTop: 100, scrollHeight: 1000, getBoundingClientRect: () => ({ top: 50 }) };
  let grown = 0;
  const openings = tops.map((top) => ({ place: { getBoundingClientRect: () => ({ top }) }, redraw: () => void (grown += 200) }));
  await openPlaces(area, openings, toEnd, async () => {
    area.scrollHeight = 1000 + grown;
  });
  assert.equal(area.scrollHeight, 1000 + 200 * tops.length);
  return area.scrollTop;
}

test("what grows above the view moves the scroll once, what grows below doesn't, and the end stays the end", async () => {
  assert.equal(await scrolledAfter([49], null), 300);
  assert.equal(await scrolledAfter([50], null), 100);
  assert.equal(await scrolledAfter([-300, 60, 49, 500], null), 500);
  let isAtEnd = false;
  assert.equal(await scrolledAfter([49, 60], () => (isAtEnd = true)), 100);
  assert.equal(isAtEnd, true);
});

test("places that open together, or while others open, move the scroll by their own height", async () => {
  const area = { scrollTop: 100, scrollHeight: 1000, getBoundingClientRect: () => ({ top: 50 }) };
  let grown = 0;
  let measures = 0;
  const open = createOpener({ area: () => area, isAtEnd: () => false, toEnd: () => assert.fail(), measure: () => (measures += 1), drawn: async () => {
    await settle();
    area.scrollHeight = 1000 + grown;
  } });
  const opening = () => ({ place: { getBoundingClientRect: () => ({ top: 0 }) }, redraw: () => void (grown += 200) });
  open(opening());
  open(opening());
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(grown, 400);
  open(opening());
  for (let step = 0; step < 8; step += 1) await settle();
  assert.deepEqual([area.scrollTop, measures], [700, 1]);
});

async function small(headers: Record<string, string>, status = 200, body = "bytes") {
  let isCancelled = false;
  const stream = new ReadableStream({ start: (controller) => controller.enqueue(new TextEncoder().encode(body)), pull: (controller) => controller.close(), cancel: () => void (isCancelled = true) }, { highWaterMark: 0 });
  const asked: string[] = [];
  const answer = await smallReader(async (path) => (asked.push(path), new Response(stream, { status, headers })))(7, "a b.png");
  return { answer, isCancelled, asked };
}

const ofSize = (width: number, height: number, bytes: number) => ({ "Content-Type": "image/png", "Picture-Width": String(width), "Picture-Height": String(height), "Content-Length": String(bytes) });

test("a large picture isn't read: its size comes before the bytes", async () => {
  const most = 5 * 1024 * 1024;
  const { answer, asked, isCancelled } = await small(ofSize(4000, 4000, most));
  assert.ok(answer.kind === "picture");
  assert.deepEqual([answer.blob.type, answer.blob.size, answer.width, isCancelled, asked], ["image/png", 5, 4000, false, ["/api/team/bots/7/file?path=a%20b.png"]]);
  assert.deepEqual(await small(ofSize(4001, 4000, 9)), { answer: { kind: "large", width: 4001, height: 4000, bytes: 9 }, isCancelled: true, asked });
  assert.deepEqual((await small(ofSize(3, 2, most + 1))).answer, { kind: "large", width: 3, height: 2, bytes: most + 1 });
  assert.equal(sizeText({ width: 6000, height: 4000, bytes: 7.2 * 1024 * 1024 }), "6000 × 4000, 7.2 MB");
});

test("what isn't a picture has no place, and only a passing refusal is asked again", async () => {
  assert.deepEqual(await small({ "Content-Type": "text/plain; charset=utf-8" }).then(({ answer, isCancelled }) => [answer, isCancelled]), [{ kind: "none", canAskAgain: false }, true]);
  assert.deepEqual((await small({ "Content-Type": "image/svg+xml", "Picture-Width": "3", "Picture-Height": "2" })).answer, { kind: "none", canAskAgain: false });
  assert.deepEqual((await small({ "Content-Type": "image/png", "Picture-Width": "3" })).answer, { kind: "none", canAskAgain: false });
  const refused = async (code: string) => (await small({}, 403, JSON.stringify({ error: { code, message: "" } }))).answer;
  assert.deepEqual([await refused("file_not_found"), await refused("files_busy")], [{ kind: "none", canAskAgain: false }, { kind: "none", canAskAgain: true }]);
  assert.deepEqual(await smallReader(() => Promise.reject(new Error("offline")))(7, "a.png"), { kind: "none", canAskAgain: true });
});
