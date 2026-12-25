import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createClaudeConversations } from "../server/adapters/claude/conversations.ts";
import { claudeTeam, eventually, refusedModel, skip } from "./claude-team.ts";

test("real Claude Code: a bot changes its model in the same conversation, undoes it, and one that is refused changes nothing", { skip, timeout: 120_000 }, async (context) => {
  const { sessions, background, terminal, startModels, startQueue, answers, written, home, folder, terminals } = await claudeTeam(context);
  const settings = () => readFileSync(`${home}/.claude/settings.json`, "utf8");
  const before = settings();
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  background.start();
  const { models, change, reaches, uses } = await startModels();
  const { write } = startQueue();
  const answered = (count: number) => eventually(`${count} answers`, async () => (answers().filter((state) => state === "finished: made-up answer").length === count ? true : null));
  write("one");
  await answered(1);
  change("claude-opus-5-6", "high");
  await reaches("done");
  write("two");
  await answered(2);
  await uses("claude-opus-5-6", "high");

  const second = change("claude-sonnet-5-6", "low");
  await reaches("changing");
  write("during");
  await reaches("done");
  await answered(3);
  await uses("claude-sonnet-5-6", "low");
  const [file = ""] = written();
  assert.equal(written().length, 1);
  const { read } = createClaudeConversations(home);
  const { entries } = await read(folder, file.replace(".jsonl", ""), null);
  assert.equal(entries.filter((entry) => entry.kind === "received" && entry.text.includes("during")).length, 1);

  assert.equal(models.undo(second, randomUUID()).kind, "saved");
  await eventually("the undo", async () => (models.viewOf(1)?.change?.kind === "done" && models.viewOf(1)?.change?.id !== second ? true : null));
  write("four");
  await answered(4);
  await uses("claude-opus-5-6", "high");

  const same = await terminal();
  change(refusedModel, "low");
  const { change: refused } = await reaches("refused");
  assert.ok(refused?.kind === "refused" && refused.words?.includes("model"));
  assert.equal((await terminal())?.session.createdAtMilliseconds, same?.session.createdAtMilliseconds);
  write("five");
  await answered(5);
  await uses("claude-opus-5-6", "high");
  assert.deepEqual([written(), settings()], [[file], before]);
  assert.equal((await terminals.list()).filter(({ isLive }) => isLive).length, 1);
  assert.equal(await sessions.turnOff(1), "turnedOff");
});
