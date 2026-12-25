import assert from "node:assert/strict";
import test from "node:test";
import { claudeTeam, eventually, pause, skip } from "./claude-team.ts";

test("real Claude Code: a change waits for the turn, can be cancelled, and stops a work only after the user accepted it", { skip, timeout: 120_000 }, async (context) => {
  const { sessions, background, works, terminal, startModels, startQueue, answers } = await claudeTeam(context);
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  background.start();
  const { models, change, reaches } = await startModels();
  const { write } = startQueue();
  const first = await eventually("the terminal", terminal);
  const isTheSame = async () => (await terminal())?.session.createdAtMilliseconds === first.session.createdAtMilliseconds;
  write("take 6 s");
  // hc says that the bot works a moment before the server confirms its first message, and until then a change is refused.
  await eventually("the turn", async () => {
    const now = models.viewOf(1)?.case;
    return now?.kind === "waits" && now.waitsFor === "turn" ? true : null;
  });
  const cancelled = change("claude-opus-5-6", "high");
  const { change: held } = await reaches("waiting");
  assert.equal(held?.kind === "waiting" && held.waitsFor, "turn");
  assert.equal(models.cancel(cancelled), "cancelled");
  await eventually("the answer", async () => (answers()[0] === "finished: made-up answer" ? true : null));
  await pause(3000);
  assert.ok(await isTheSame());

  write("in the background: sleep 90");
  await eventually("the work", async () => (JSON.stringify(works()) === '["Made-up sleep 90"]' ? true : null));
  await eventually("the answer", async () => (answers()[1] === "finished: made-up answer" ? true : null));
  change("claude-opus-5-6", "high");
  await pause(4000);
  const { change: waiting } = await reaches("waiting");
  assert.ok(waiting?.kind === "waiting" && waiting.waitsFor === "background" && (await isTheSame()));
  const view = background.viewOf(1, 1);
  change("claude-opus-5-6", "high", { kind: "stop", keys: view.kind === "known" ? view.keys : [] });
  await reaches("done");
  assert.ok(!(await isTheSame()));
  assert.deepEqual(works(), []);
  assert.equal(await sessions.turnOff(1), "turnedOff");
});
