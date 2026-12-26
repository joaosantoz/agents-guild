import assert from "node:assert/strict";
import test from "node:test";
import { createRiser, type Item, longestWay, type Moment, newestOf, type Rise, riseOf, riseOfQuestion, shownOf } from "../web/motion/arrivals.ts";
import { createMover } from "../web/motion/mover.ts";

const isQuestion = (one: string) => one === "box";
const item = (key: string, by: Item["by"] = "bot"): Item => ({ key, by });
const now: Moment = { way: "moves", isAtEnd: true, isSettled: true, isReading: false, isSentByHand: false, hasPermission: false };
const ofBot: Rise = { way: "moves", seconds: 0.45, fades: true };
const stillRise: Rise = { way: "still", seconds: 0, fades: false };

test("only what comes after everything that was already seen is new", () => {
  const seen = new Set(["b", "c"]);
  assert.deepEqual(newestOf(seen, [item("a"), item("b"), item("c")]), []);
  assert.deepEqual(newestOf(seen, [item("a"), item("b"), item("c"), item("d")]), [item("d")]);
  assert.deepEqual(newestOf(new Set(), [item("a")]), [item("a")]);
  assert.deepEqual(newestOf(seen, [item("b")]), []);
  assert.deepEqual(newestOf(seen, [item("b"), item("d")]), [item("d")]);
});

test("one message of a bot moves with a fade, and one of the user only when the hand sent it", () => {
  assert.deepEqual(riseOf([item("a")], now), ofBot);
  assert.deepEqual(riseOf([item("a", "user")], now), stillRise);
  assert.deepEqual(riseOf([item("a", "user")], { ...now, isSentByHand: true }), { way: "moves", seconds: 0.35, fades: false });
  assert.deepEqual(riseOf([item("a", "app")], now), stillRise);
});

test("two at once, or in a conversation that isn't at its end, just opened, being read or with a permission open, appear in their place", () => {
  assert.deepEqual(riseOf([item("a"), item("b")], now), stillRise);
  assert.deepEqual(riseOf([], now), stillRise);
  for (const change of [{ isAtEnd: false }, { isSettled: false }, { isReading: true }, { hasPermission: true }]) {
    assert.deepEqual(riseOf([item("a")], { ...now, ...change }), stillRise);
    assert.deepEqual(riseOfQuestion({ ...now, ...change }), stillRise);
  }
});

test("the box of a question moves", () => {
  assert.deepEqual(riseOfQuestion(now), { way: "moves", seconds: 0.42, fades: false });
});

test("a message that comes with the box of a question is the one that fades", () => {
  assert.deepEqual([shownOf(["message", "box"], isQuestion), shownOf(["box"], isQuestion), shownOf([], isQuestion)], ["message", "box", undefined]);
});

function world() {
  const asked: ((at: number) => void)[] = [];
  let at = 1000;
  const riser = createRiser(createMover((work) => void asked.push(work)));
  const run = (frames: number) => {
    for (let frame = 0; frame < frames; frame += 1) {
      at += 10;
      asked.shift()?.(at);
    }
  };
  const [talk, added] = [{ style: { transform: "", opacity: "" } }, { style: { transform: "", opacity: "" } }];
  const down = () => Number(/translateY\((.*)px\)/.exec(talk.style.transform)?.[1] ?? 0);
  return { riser, run, asked, talk, added, down };
}

test("the conversation begins where it was seen, and two in a row add up", () => {
  const { riser, run, asked, talk, added, down } = world();
  const ended: string[] = [];
  riser.rise(talk, added, 60, ofBot, () => void ended.push("first"));
  assert.deepEqual([down(), added.style.opacity], [60, "0.000"]);
  run(6);
  const before = down();
  assert.ok(before > 0 && before < 60);
  riser.rise(talk, added, 40, ofBot, () => void ended.push("second"));
  assert.ok(Math.abs(down() - before - 40) < 0.02);
  run(200);
  assert.deepEqual([down(), talk.style.transform, added.style.opacity, ended, asked.length], [0, "", "", ["second"], 0]);
});

test("a message taller than the longest way begins at the longest way", () => {
  const { riser, talk, added, down } = world();
  riser.rise(talk, added, 900, ofBot, () => {});
  assert.equal(down(), longestWay);
});

test("a movement that must end does so at once", () => {
  const { riser, run, asked, talk, added, down } = world();
  let isEnded = false;
  riser.rise(talk, added, 60, ofBot, () => (isEnded = true));
  run(3);
  riser.finish();
  assert.deepEqual([down(), added.style.opacity, isEnded], [0, "", true]);
  run(1);
  assert.equal(asked.length, 0);
});

test("with less movement only the new message fades", () => {
  const { riser, run, talk, added } = world();
  riser.rise(talk, added, 60, { ...ofBot, way: "fades" }, () => {});
  assert.deepEqual([talk.style.transform, added.style.opacity], ["", "0.000"]);
  run(200);
  assert.equal(added.style.opacity, "");
});

test("a box that closed lets the conversation down from where it was seen", () => {
  const { riser, run, talk, down } = world();
  riser.rise(talk, null, -80, { way: "moves", seconds: 0.35, fades: false }, () => {});
  assert.equal(down(), -80);
  run(200);
  assert.equal(down(), 0);
  riser.rise(talk, null, -4000, { way: "moves", seconds: 0.35, fades: false }, () => {});
  assert.equal(down(), -longestWay);
});
