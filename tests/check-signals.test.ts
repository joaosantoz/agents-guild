import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { sendSignal, type Target } from "../server/adapters/checks/signals.ts";
import { groupOf, programsIn, withDescendants } from "../server/adapters/checks/table.ts";

const [server, serverGroup, keeper] = [500, 400, 600];
const ours = [keeper, keeper, server, serverGroup];

function sentTo(target: Target, protectedNumbers: readonly number[] = ours, failure?: string) {
  const calls: (readonly [number, string])[] = [];
  const result = sendSignal(target, "SIGKILL", protectedNumbers, (number, signal) => {
    calls.push([number, signal]);
    if (failure) throw Object.assign(new Error(failure), { code: failure });
  });
  return { result, calls };
}

for (const kind of ["group", "process"] as const) {
  for (const [what, number] of [["nothing", undefined], ["null", null], ["not a number", Number.NaN], ["a text", "700"], ["a fraction", 700.5], ["infinity", Infinity], ["0", 0], ["1", 1], ["-1", -1], ["a negative number", -700], ["the server", server], ["the group of the server", serverGroup], ["the keeper", keeper]] as const) {
    test(`no signal goes to a ${kind} that is ${what}`, () => {
      assert.deepEqual(sentTo({ kind, number: number as number }), { result: "refused", calls: [] });
    });
  }
}

test("no signal goes out when the server or the keeper isn't known", () => {
  for (const unknown of [[], [keeper, 0], [keeper, Number.NaN], [keeper, 1]]) assert.deepEqual(sentTo({ kind: "group", number: 700 }, unknown), { result: "refused", calls: [] });
});

test("a signal goes once to the group or to the process, and a program that is gone isn't an error", () => {
  assert.deepEqual(sentTo({ kind: "group", number: 700 }), { result: "sent", calls: [[-700, "SIGKILL"]] });
  assert.deepEqual(sentTo({ kind: "process", number: 700 }), { result: "sent", calls: [[700, "SIGKILL"]] });
  assert.equal(sentTo({ kind: "group", number: 700 }, ours, "ESRCH").result, "gone");
  assert.equal(sentTo({ kind: "group", number: 700 }, ours, "EPERM").result, "refused");
});

test("only one function of the Check sends signals", () => {
  const folder = fileURLToPath(new URL("../server/adapters/checks/", import.meta.url));
  const senders = globSync(`${folder}*.ts`).filter((path) => /\bkill\b|\bAbortSignal\b|\btimeout:(?! longestWait)/.test(readFileSync(path, "utf8")));
  assert.deepEqual(senders.map((path) => path.slice(folder.length)), ["signals.ts"]);
});

const day = "Thu Dec 24 21:00:0";
const programs = programsIn(`
  700     600   700 Ss   ${day}1 2026
  701   700   700 S    ${day}2 2026
  702   701   702 S+   ${day}3 2026
  703   702   703 S    ${day}4 2026
  704   700   700 Z    ${day}4 2026
  800     1   800 S    ${day}5 2026
`);
const leader = { number: 700, startedAt: `${day}1 2026` };
const numbers = (found: readonly { readonly number: number }[]) => found.map(({ number }) => number);

test("the list of programs has the number, the parent, the group and the start, and leaves out the ended ones", () => {
  assert.deepEqual(programs[0], { ...leader, parent: 600, group: 700 });
  assert.deepEqual(numbers(programs), [700, 701, 702, 703, 800]);
});

test("a group whose number belongs to another program now isn't the group of the Check", () => {
  assert.deepEqual(numbers(groupOf(programs, leader)), [700, 701]);
  assert.deepEqual(groupOf(programs, { ...leader, startedAt: `${day}0 2026` }), []);
  assert.deepEqual(numbers(groupOf(programs.slice(1), leader)), [701]);
});

test("the descendants are followed out of the group, and never from a number that another program has now", () => {
  assert.deepEqual(numbers(withDescendants(programs, [leader])), [700, 701, 702, 703]);
  assert.deepEqual(withDescendants(programs, [{ number: 702, startedAt: `${day}9 2026` }]), []);
});
