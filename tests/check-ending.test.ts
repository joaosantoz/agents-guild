import assert from "node:assert/strict";
import { Readable } from "node:stream";
import test from "node:test";
import { createEnding, oursIn } from "../server/adapters/checks/ending.ts";
import { linesOf } from "../server/adapters/checks/lines.ts";
import type { Target } from "../server/adapters/checks/signals.ts";
import { type Program, programInStat } from "../server/adapters/checks/table.ts";

const ours = [600, 600, 500, 400];
const leader: Program = { number: 700, startedAt: "a", parent: 600, group: 700 };
const outside: Program = { number: 702, startedAt: "b", parent: 700, group: 702 };
const other: Program = { number: 900, startedAt: "c", parent: 1, group: 900 };

function world(readings: readonly (readonly Program[] | "fails")[], isStillOurChild = false) {
  const left = [...readings];
  const sent: string[] = [];
  const read = () => {
    const next = left.length > 1 ? left.shift() : left[0];
    if (next === undefined || next === "fails") throw new Error("ps failed");
    return next;
  };
  const send = ({ kind, number }: Target, name: NodeJS.Signals) => {
    sent.push(`${kind} ${number} ${name}`);
    return "sent" as const;
  };
  return { sent, end: () => createEnding(leader, ours, () => isStillOurChild, { read, send, lookMilliseconds: 1, longestKillMilliseconds: 0, tries: 3 })(0) };
}

test("the group and a descendant outside it get a signal, and another program never does", async () => {
  const { sent, end } = world([[leader, outside, other], [leader, outside, other], [leader, outside, other], [other]]);
  assert.equal(await end(), 0);
  assert.deepEqual(sent, ["group 700 SIGTERM", "process 702 SIGTERM"]);
});

test("a descendant whose number passed to another program right before the signal gets none", async () => {
  const { sent, end } = world([[leader, outside], [leader, outside], [leader, { ...outside, startedAt: "z", parent: 1 }], [other]]);
  assert.equal(await end(), 0);
  assert.deepEqual(sent, ["group 700 SIGTERM"]);
});

test("a descendant that is in the group of the server gets no signal", async () => {
  const { sent, end } = world([[leader, { ...outside, group: 400 }]]);
  assert.equal(await end(), 2);
  assert.deepEqual(sent, ["group 700 SIGTERM"]);
});

test("a list of programs that fails is asked again, and nothing is left behind", async () => {
  const { sent, end } = world(["fails", "fails", [leader], "fails", [leader], []]);
  assert.equal(await end(), 0);
  assert.deepEqual(sent, ["group 700 SIGTERM"]);
});

test("without the list of programs only a group that is certainly ours is ended, and the result says that it isn't known", async () => {
  const known = world(["fails"], true);
  assert.deepEqual([await known.end(), known.sent], [null, ["group 700 SIGKILL"]]);
  const notKnown = world(["fails"]);
  assert.deepEqual([await notKnown.end(), notKnown.sent], [null, []]);
});

test("the server and the keeper are known only when both are in the list", () => {
  const programs = [{ ...other, number: 500, group: 400 }, { ...other, number: 600, group: 600 }];
  assert.deepEqual(oursIn(programs, [600, 500]), [600, 600, 500, 400]);
  assert.deepEqual(oursIn(programs, [600, 501]), []);
});

test("a line ends only at a line break, and one without its end isn't given", async () => {
  const separator = String.fromCodePoint(0x2028);
  const found: string[] = [];
  for await (const line of linesOf(Readable.from([Buffer.from(`{"a":"x${separator}`), Buffer.from('y"}\n{"b"')]))) found.push(line);
  assert.deepEqual(found, [`{"a":"x${separator}y"}`]);
});

const stat = (state: string) => `702 (a) R (b c) ${state} 700 701 7 0 -1 4194304 1 2 3 4 5 6 7 8 20 0 1 0 98765 1000 10\n`;

test("a program of Linux is read with its start counted since the machine began, also with a strange name", () => {
  assert.deepEqual(programInStat(stat("S"), "boot"), { number: 702, parent: 700, group: 701, startedAt: "boot 98765" });
  assert.deepEqual([programInStat(stat("Z"), "boot"), programInStat("", "boot")], [null, null]);
});
