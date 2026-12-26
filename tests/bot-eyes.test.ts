import assert from "node:assert/strict";
import test from "node:test";
import { closedEye } from "../web/bots/eyes.ts";
import type { Face } from "../web/bots/motion.ts";

// How far the middle of the line goes down from its ends.
const bend = (face: Face): number | null => {
  const line = closedEye(face, 20, 40, 4);
  if (line === null) return null;
  return Number(/q\S+ (\S+)/.exec(line)?.[1] ?? 0);
};

test("the eyes of a bot that is stopped or off are closed and curve down, and only a problem has flat ones", () => {
  assert.equal(closedEye("stopped", 20, 40, 4), "M16 40.2q4 6 8 0");
  assert.equal(closedEye("off", 20, 40, 4), closedEye("stopped", 20, 40, 4));
  assert.equal(closedEye("problem", 20, 40, 4), "M16 40h8");
  assert.ok((bend("done") ?? 0) < 0, "a new answer smiles");
  assert.deepEqual((["thinks", "works", "asks", "unknown", "awake"] as const).map(bend), [null, null, null, null, null]);
});
