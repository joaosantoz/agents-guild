import assert from "node:assert/strict";
import test from "node:test";
import { createMover, inPlace } from "../web/motion/mover.ts";
import { createOpening, type Way } from "../web/motion/opening.ts";
import { createSlide } from "../web/motion/slide.ts";
import { stepOf } from "../web/motion/spring.ts";

const element = () => ({ style: { transform: "", opacity: "" }, inert: false });

function world() {
  const asked: ((now: number) => void)[] = [];
  let now = 1000;
  const mover = createMover((work) => void asked.push(work));
  const run = (frames: number, each = 10) => {
    for (let frame = 0; frame < frames; frame += 1) {
      now += each;
      asked.shift()?.(now);
    }
  };
  return { mover, run, asked };
}

const rightOf = ({ style }: { readonly style: { readonly transform: string } }) => Number(/translateX\((.*)px\)/.exec(style.transform)?.[1] ?? 0);

function profile({ how = "moves" }: { readonly how?: Way } = {}) {
  const { mover, run, asked } = world();
  const state = { how };
  const ended: string[] = [];
  const opening = createOpening({ piece: mover.piece(), way: () => state.how, away: () => ({ right: 300 }), opens: 0.38, closes: 0.32 });
  const open = (one = element()) => {
    opening.enter(one, () => void ended.push("open"));
    return one;
  };
  const close = (one: ReturnType<typeof element>) => opening.leave(one, () => void ended.push("closed"));
  return { mover, run, asked, ended, state, open, close };
}

test("the spring gets to its place without going past it, and stops there", () => {
  const places: number[] = [];
  let spring = { at: 300, speed: 0 };
  while (spring.at !== 0 && places.length < 200) {
    spring = stepOf(spring, 0, { seconds: 0.38, passed: 0.01, fine: 0.1 });
    places.push(spring.at);
  }
  assert.ok(places.length > 20 && places.length < 80, `${places.length} steps`);
  assert.ok(places.every((at, index) => at >= 0 && at < (places[index - 1] ?? 300)));
  assert.deepEqual(spring, { at: 0, speed: 0 });
});

const placeAfter = (count: number) => Array.from({ length: count }).reduce<{ at: number; speed: number }>((spring) => stepOf(spring, 0, { seconds: 0.38, passed: 0.12 / count, fine: 0.001 }), { at: 300, speed: 0 });

test("the size of the steps doesn't change where the spring is", () => {
  assert.ok(Math.abs(placeAfter(1).at - placeAfter(12).at) < 0.01);
});

test("what opens comes from outside, ends in its place, and no frame is asked after it", () => {
  const { run, asked, ended, open } = profile();
  const one = open();
  assert.equal(rightOf(one), 300);
  run(5);
  assert.ok(rightOf(one) < 300 && rightOf(one) > 0);
  assert.equal(asked.length, 1);
  run(200);
  assert.deepEqual([one.style, ended, asked.length], [{ transform: "", opacity: "" }, ["open"], 0]);
});

test("closed in the middle, it turns around from where it was, and gets no more clicks", () => {
  for (const frames of [6, 14]) {
    const { run, ended, open, close } = profile();
    const one = open();
    run(frames);
    const before = rightOf(one);
    close(one);
    assert.deepEqual([one.inert, rightOf(one)], [true, before]);
    run(2);
    assert.ok(Math.abs(rightOf(one) - before) < 60, `${before} to ${rightOf(one)}`);
    run(200);
    assert.deepEqual([rightOf(one), ended], [300, ["closed"]]);
  }
});

test("opened again while it leaves, the new element begins where the old one was", () => {
  const { run, ended, open, close } = profile();
  const one = open();
  run(200);
  close(one);
  run(8);
  const before = rightOf(one);
  assert.ok(before > 0 && before < 300);
  const next = open();
  assert.deepEqual([next.inert, rightOf(next)], [false, before]);
  run(200);
  assert.deepEqual([rightOf(next), ended], [0, ["open", "open"]]);
});

test("five fast changes end in the last one, also when a frame takes long", () => {
  const { run, ended, asked, open, close } = profile();
  let one = open();
  for (const isOpen of [false, true, false, true]) {
    run(2, 400);
    if (isOpen) one = open();
    else close(one);
  }
  run(300);
  assert.deepEqual([rightOf(one), one.inert, ended, asked.length], [0, false, ["open"], 0]);
});

test("without the hand it opens and closes at once, also in the middle of a movement", () => {
  const { run, ended, asked, state, open, close } = profile({ how: "still" });
  const one = open();
  assert.deepEqual([rightOf(one), ended], [0, ["open"]]);
  close(one);
  assert.deepEqual([one.inert, ended, asked.length], [true, ["open", "closed"], 0]);
  state.how = "moves";
  const next = open();
  run(5);
  state.how = "still";
  close(next);
  assert.deepEqual(ended, ["open", "closed", "closed"]);
  run(3);
  assert.equal(asked.length, 0);
});

test("with less movement it only fades", () => {
  const { run, ended, open, close } = profile({ how: "fades" });
  const one = open();
  assert.deepEqual(one.style, { transform: "", opacity: "0.000" });
  run(5);
  assert.equal(one.style.transform, "");
  assert.ok(Number(one.style.opacity) > 0);
  run(200);
  close(one);
  run(200);
  assert.deepEqual([one.style, ended], [{ transform: "", opacity: "0.000" }, ["open", "closed"]]);
});

test("a page that must be still ends everything that moves at once", () => {
  const { mover, run, asked, ended, open } = profile();
  const one = open();
  run(3);
  mover.finishAll();
  assert.deepEqual([rightOf(one), ended], [0, ["open"]]);
  run(1);
  assert.equal(asked.length, 0);
});

test("two things that move share one loop", () => {
  const { mover, run, asked } = world();
  const shown = [element(), element()];
  for (const one of shown) {
    const piece = mover.piece();
    piece.stop({ ...inPlace, size: 0.9 });
    piece.showIn(one);
    piece.move({ to: inPlace, seconds: 0.25, ended: () => {} });
  }
  assert.equal(asked.length, 1);
  run(4);
  assert.equal(asked.length, 1);
  assert.equal(shown[0]?.style.transform, shown[1]?.style.transform);
  run(200);
  assert.equal(asked.length, 0);
});

function conversation({ places = [150, 60] }: { readonly places?: readonly number[] } = {}) {
  const { mover, run, asked } = world();
  const slide = createSlide(mover, 2);
  const state = { isOpen: false };
  // Without the profile each one is more to the right.
  const parts = places.map((far) => {
    const one = element();
    return { element: one, left: () => (state.isOpen ? 20 : 20 + far) + rightOf(one) };
  });
  const change = (isOpen: boolean, way: Way = "moves") => {
    slide.hold(parts);
    state.isOpen = isOpen;
    slide.go(way, 0.38);
  };
  return { run, asked, parts, change, slide, lefts: () => parts.map(({ left }) => left()) };
}

test("the conversation goes from where it was seen to its new place, and all of it arrives together", () => {
  const { run, asked, parts, change, lefts } = conversation();
  change(true);
  assert.deepEqual(lefts(), [170, 80]);
  run(8);
  const [names = 0, text = 0] = lefts().map((left) => left - 20);
  assert.ok(names > 0 && names < 150);
  assert.ok(Math.abs(names / 150 - text / 60) < 0.01);
  run(200);
  assert.deepEqual([lefts(), parts[0]?.element.style.transform, asked.length], [[20, 20], "", 0]);
});

test("closed in the middle, the conversation turns around from where it is seen", () => {
  const { run, change, lefts } = conversation();
  change(true);
  run(8);
  const before = lefts();
  change(false);
  assert.ok(lefts().every((left, index) => Math.abs(left - (before[index] ?? 0)) < 0.02));
  // It keeps its speed, so it still goes on a little before it turns.
  run(1, 4);
  assert.ok(lefts().every((left, index) => left < (before[index] ?? 0) - 0.02));
  run(200);
  assert.deepEqual(lefts(), [170, 80]);
});

test("a conversation that the profile covers doesn't move, and without the hand it changes at once", () => {
  const covered = conversation({ places: [0, 0] });
  covered.change(true);
  assert.equal(covered.asked.length, 0);
  for (const way of ["still", "fades"] as const) {
    const { run, asked, change, lefts } = conversation();
    change(true);
    run(5);
    change(false, way);
    assert.deepEqual(lefts(), [170, 80]);
    run(2);
    assert.equal(asked.length, 0);
  }
});

test("a movement that begins after a pause doesn't skip its first frame", () => {
  const { mover, run } = world();
  const one = element();
  const piece = mover.piece();
  const open = () => {
    piece.stop({ ...inPlace, right: 300 });
    piece.showIn(one);
    piece.move({ to: inPlace, seconds: 0.38, ended: () => {} });
  };
  open();
  run(200);
  open();
  run(1, 5000);
  assert.equal(rightOf(one), 300);
});

test("another conversation doesn't take the place of the one before, which ends in its own", () => {
  const { mover, run } = world();
  const slide = createSlide(mover, 1);
  const [first, second] = [element(), element()];
  let far = 0;
  const slidOf = (one: ReturnType<typeof element>) => ({ element: one, left: () => far + rightOf(one) });
  slide.hold([slidOf(first)]);
  far = -150;
  slide.go("moves", 0.38);
  run(6);
  assert.ok(rightOf(first) > 0);
  slide.hold([slidOf(second)]);
  far = -100;
  slide.go("moves", 0.38);
  assert.deepEqual([rightOf(first), rightOf(second)], [0, -50]);
});
