import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { marksIn } from "../server/core/ports/conversations.ts";
import { turnOf } from "../server/core/team/turn.ts";
import { claudeTeam, eventually } from "./claude-team.ts";

// A message arrives and is answered seven times, while each earlier one left a work of this kind running.
export async function answersWhileRunning(context: TestContext, kind: "command" | "subagent", messageOf: (index: number) => string): Promise<void> {
  const { team, sessions, ready, terminal, background, works, startQueue, answers, entriesOf } = await claudeTeam(context);
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  background.start();
  await ready();
  const { write } = startQueue();
  for (const index of Array.from({ length: 7 }).keys()) {
    write(messageOf(index));
    await eventually(`the answer to the message ${index}`, async () => (String(answers()[index]).startsWith("finished") ? true : null));
    assert.deepEqual([works().length, (await terminal())?.status?.state], [index + 1, "working"]);
  }
  assert.deepEqual(new Set(answers()), new Set(["finished: made-up answer"]));
  const entries = await entriesOf(team.sessions.bot(1)?.session?.conversation ?? "");
  const marks = entries.flatMap((entry) => (entry.kind === "received" ? marksIn(entry.text) : []));
  const left = marks.map((mark) => turnOf(entries, mark, true)).map((turn) => (turn.kind === "finished" ? turn.works?.map((work) => work.kind) : turn.kind));
  assert.deepEqual(left, marks.map(() => [kind]));
  assert.equal(marks.length, 7);
  assert.equal(await sessions.turnOff(1), "turnedOff");
}
