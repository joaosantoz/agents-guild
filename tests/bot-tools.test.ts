import assert from "node:assert/strict";
import { test } from "node:test";
import { drawings } from "../web/bots/drawings.ts";
import { backMilliseconds, isBusy, toolCourse, tools } from "../web/bots/tools.ts";

const all = Object.values(tools);
const beginsAt = (bot: number, now: number): number => now + toolCourse(tools.smith, bot, 64, "none", now).start.milliseconds;

test("every class has a tool or a hat that moves, only while the bot thinks or works", () => {
  assert.deepEqual(Object.keys(tools).toSorted(), Object.keys(drawings).toSorted());
  assert.deepEqual((["thinks", "works", "asks", "stopped", "done", "problem", "off", "awake"] as const).filter(isBusy), ["thinks", "works"]);
});

test("each turn begins and ends in the place of the tool, with its steps in order and a rest inside", () => {
  for (const { steps } of all) {
    const [first, last] = [steps[0], steps.at(-1)];
    assert.deepEqual([first, last?.at, (last?.turn ?? 0) % 360, last?.down ?? 0, last?.across ?? 0], [{ at: 0 }, 1, 0, 0, 0]);
    assert.deepEqual(steps.map(({ at }) => at), steps.map(({ at }) => at).toSorted((one, other) => one - other));
  }
});

test("the turns of a bot begin at the same moment in all its pictures, and those of another bot at another one", () => {
  const { milliseconds } = tools.smith;
  const between = (first: number, second: number): number => Math.abs(Math.round(first - second)) % milliseconds;
  assert.equal(between(beginsAt(3, 1000), beginsAt(3, 5432)), 0);
  assert.ok(between(beginsAt(3, 1000), beginsAt(4, 1000)) > 200);
});

test("the way to the first turn begins where the tool is, and always has its time to go back", () => {
  for (let now = 0; now < 2000; now += 37) {
    const { start } = toolCourse(tools.smith, 1, 38, "matrix(1, 0, 0, 1, 4, 0)", now);
    assert.ok(start.milliseconds >= backMilliseconds);
    assert.equal(start.keyframes[0]?.transform, "matrix(1, 0, 0, 1, 4, 0)");
    assert.equal(start.keyframes[1]?.transform, start.keyframes[2]?.transform);
  }
  const { turn } = toolCourse(tools.smith, 1, 38, "none", 0);
  assert.equal(turn.keyframes[0]?.transform, turn.keyframes.at(-1)?.transform);
});

test("the hammer goes back a little and strikes to the right, away from the body", () => {
  const turns = tools.smith.steps.map(({ turn = 0 }) => turn);
  assert.deepEqual(turns.filter((turn) => turn !== 0), [-5, 24, 20, -5, 24, 20]);
});
