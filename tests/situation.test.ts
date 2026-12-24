import assert from "node:assert/strict";
import test from "node:test";
import type { AgentView } from "../contract/state.ts";
import { situationOf, situationsByAttention } from "../web/agents/situation.ts";

const now = 1_000_000;
const agent: AgentView = {
  address: "t1", createdAtMilliseconds: now - 200_000, machine: null, isReachable: true, agent: "droid", title: "Example", hasReportedStatus: true, status: "done", blockedKind: null, statusMessage: null,
  statusChangedAtMilliseconds: now - 5000, noMessageBoxBecause: null, heldBecause: null, turn: 2, turnSeenInHerdr: 0, location: null, repository: null, branch: null,
};
const situation = (changes: Partial<AgentView>, lastTurnSeen = 1) => situationOf({ ...agent, ...changes }, lastTurnSeen, now);

test("a block and an error show at once, before anything else", () => {
  const silent = { hasReportedStatus: false, statusChangedAtMilliseconds: now } as const;
  assert.equal(situation({ ...silent, status: "blocked" }), "needsYou");
  assert.equal(situation({ ...silent, status: "error" }), "error");
});

test("an agent that never gave a status is starting for 90 s", () => {
  const silent = { hasReportedStatus: false, status: null } as const;
  assert.equal(situation({ ...silent, createdAtMilliseconds: now - 90_000 }), "starting");
  assert.equal(situation({ ...silent, createdAtMilliseconds: now - 90_001 }), "didNotStart");
});

test("a new turn is finished only after 5 s without work", () => {
  assert.equal(situation({ status: "working" }), "working");
  (["done", "idle"] as const).forEach((status) => {
    assert.equal(situation({ status, statusChangedAtMilliseconds: now - 4999 }), "working");
    assert.equal(situation({ status }), "finished");
    assert.equal(situation({ status, statusChangedAtMilliseconds: null }), "finished");
  });
});

test("a turn seen here or in Herdr isn't new, and shows as stopped at once", () => {
  assert.equal(situation({}, 2), "stopped");
  assert.equal(situation({ turnSeenInHerdr: 2 }, 0), "stopped");
  assert.equal(situation({ statusChangedAtMilliseconds: now, status: "idle" }, 2), "stopped");
});

test("a status that was cleared, or that the app doesn't know, isn't taken for a start", () => {
  assert.equal(situation({ status: null }), "withoutStatus");
  assert.equal(situation({ status: "unknown" }), "withoutStatus");
  assert.equal(situation({ status: null, hasReportedStatus: "unknown" }), "withoutStatus");
});

test("the situations are in the order of the list", () => {
  assert.deepEqual(situationsByAttention, ["needsYou", "error", "didNotStart", "finished", "working", "starting", "stopped", "withoutStatus"]);
});
