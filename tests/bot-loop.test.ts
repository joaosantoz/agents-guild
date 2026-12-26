import assert from "node:assert/strict";
import test from "node:test";
import { blinkAt, blinkOver, type Drawn, glideForEver, glideOver, type Place } from "../web/bots/loop.ts";
import type { Step } from "../web/bots/motion.ts";

const numbers = (text: string) => (text.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);

const at = (first: number, second: number, where: number) => 3 * (1 - where) ** 2 * where * first + 3 * (1 - where) * where ** 2 * second + where ** 3;

// How the browser reads a curve and the keyframes.
function eased(easing: string | undefined, part: number): number {
  if (!easing || easing === "linear") return part;
  const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = numbers(easing.replace("cubic-bezier", ""));
  let [low, high] = [0, 1];
  for (let turn = 0; turn < 50; turn += 1) {
    const middle = (low + high) / 2;
    if (at(x1, x2, middle) < part) low = middle;
    else high = middle;
  }
  return at(y1, y2, (low + high) / 2);
}

function shownAt({ keyframes, milliseconds }: Drawn, time: number): readonly number[] {
  const part = time / milliseconds;
  const next = keyframes.findIndex(({ offset }) => Number(offset) > part);
  const [from, to] = [keyframes[next - 1] ?? assert.fail(), keyframes[next] ?? assert.fail()];
  const way = eased(from.easing, (part - Number(from.offset)) / (Number(to.offset) - Number(from.offset)));
  const [one, other] = [from, to].map(({ transform }) => numbers(String(transform)));
  return (one ?? []).map((value, index) => value + ((other?.[index] ?? 0) - value) * way);
}

const curve = "cubic-bezier(0.22, 1, 0.36, 1)";
const steps: readonly Step[] = ([[7, 3, 560], [-7, 3, 500], [7, 4, 680], [-7, 3, 460]] as const).map(([x, y, milliseconds], index) => ({ x, y, milliseconds, blinks: index === 2 }));
const target = ({ x, y }: Pick<Step, "x" | "y">): Place => [x, y, x / 4];

// The movement that the page had: each step is a new transition from what is on the screen.
function transitionsAt(from: Place, glideMilliseconds: number, time: number): Place {
  let [now, passed]: [Place, number] = [from, 0];
  for (const step of steps) {
    const way = eased(curve, Math.min(1, Math.min(step.milliseconds, time - passed) / glideMilliseconds));
    const [across, down, turn] = target(step);
    now = [now[0] + (across - now[0]) * way, now[1] + (down - now[1]) * way, now[2] + (turn - now[2]) * way];
    passed += step.milliseconds;
    if (passed > time) break;
  }
  return now;
}

for (const glideMilliseconds of [280, 600]) {
  test(`a sequence is the same movement as one transition for each step, with a glide of ${glideMilliseconds} ms`, () => {
    const from: Place = [2, -5, 1];
    const drawn = glideOver(steps, from, glideMilliseconds, target);
    const times = Array.from({ length: 220 }, (_, index) => index * 10);
    const far = times.map((time) => Math.max(...shownAt(drawn, time).map((value, index) => Math.abs(value - (transitionsAt(from, glideMilliseconds, time)[index] ?? 0)))));
    assert.ok(Math.max(...far) < 0.01, String(Math.max(...far)));
  });
}

test("the turn that repeats begins where it ends, and where the way before it ends", () => {
  const turn = glideForEver(steps, 600, target);
  const [first, last] = [turn.keyframes[0], turn.keyframes.at(-1)].map((frame) => numbers(String(frame?.transform)));
  const way = glideOver([...steps, ...steps], [40, -40, 20], 600, target).keyframes.at(-1);
  for (const [index, value] of (first ?? assert.fail()).entries()) {
    assert.ok(Math.abs(value - (last?.[index] ?? 0)) < 0.002);
    assert.ok(Math.abs(value - (numbers(String(way?.transform))[index] ?? 0)) < 0.002);
  }
});

const lidsBefore = (time: number) => {
  const way = eased("cubic-bezier(0, 0, 0.58, 1)", time / 270);
  return way < 0.4 ? 1 - (0.9 * way) / 0.4 : 0.1 + (0.9 * (way - 0.4)) / 0.6;
};

test("the lids close and open in 270 ms with the curve of before, only in a step that blinks", () => {
  const drawn = blinkOver(steps);
  for (let time = 0; time < 270; time += 9) assert.ok(Math.abs((shownAt(drawn, 1060 + time)[0] ?? 0) - lidsBefore(time)) < 0.005, String(time));
  for (const time of [0, 300, 700, 1059, 1331, 2000]) assert.equal(shownAt(drawn, time)[0], 1);
});

test("a blink goes on after a change of face, until its end, and another doesn't begin before it", () => {
  const next: readonly Step[] = [{ x: 0, y: 0, milliseconds: 20, blinks: true }, { x: 0, y: 0, milliseconds: 900, blinks: false }, { x: 0, y: 0, milliseconds: 500, blinks: true }];
  for (const since of [1, 30, 60, 90, 200, 260]) {
    const drawn = blinkOver(next, since);
    for (let time = 0; time < 270 - since; time += 7) assert.ok(Math.abs((shownAt(drawn, time)[0] ?? 0) - lidsBefore(since + time)) < 0.01, `${since} ${time}`);
    assert.equal(shownAt(drawn, 280)[0], 1);
    assert.ok(Math.abs((shownAt(drawn, 920 + 100)[0] ?? 0) - lidsBefore(100)) < 0.01);
    assert.deepEqual([blinkAt(next, since, 0), blinkAt(next, since, 269 - since), blinkAt(next, since, 271 - since), blinkAt(next, since, 1000)], [since, 269, null, 80]);
    assert.ok(Math.abs(blinkOver([], since).milliseconds - (270 - since)) < 0.001);
  }
  assert.equal(blinkAt(next, null, 5), 5);
});
