import assert from "node:assert/strict";
import test from "node:test";
import { until } from "./sessions.ts";
import { rowsIn } from "./team-folders.ts";
import { WebSocket } from "ws";
import { askAll, skip, states, statesOf, teamOf, withLateClock, within } from "./queue-team.ts";

test("real hc: after the hour, the question about the limit is closed, and a permission or a question with a key pressed isn't", { skip, timeout: 180_000 }, async (context) => {
  const { server, received, path } = await teamOf(context, ["maple", "biscuit", "pebble"], withLateClock);
  const terminals = () => rowsIn(path, "select bot, address, terminal_created_ms, conversation from session order by id");
  const before = terminals();
  // The three open at the same time, so their sessions can have any order.
  const beforeOf = (bot: number) => (before.find((row) => (row as readonly unknown[])[0] === bot) ?? []) as readonly unknown[];
  await askAll(server, ["work until the question", "work until the question of a permission", "work until the question"]);
  await until(() => statesOf(server).every((state) => state === "asking"));
  const [, address, created] = beforeOf(3);
  const socket = new WebSocket(`${server.origin.replace("http", "ws")}/api/terminals/${String(address)}/${String(created)}`, ["agents-guild", `token.${server.token}`], { origin: server.origin });
  context.after(() => socket.close());
  let screen = "";
  socket.on("open", () => socket.send(JSON.stringify({ type: "resize", columns: 80, rows: 24 })));
  socket.on("message", (data) => void (screen += String(data)));
  await until(() => screen.includes("Stop and wait"), () => `, with the screen ${JSON.stringify(screen)}`);
  socket.send(JSON.stringify({ type: "ping" }));
  await until(() => screen.includes('"type":"beat"'));
  socket.send(JSON.stringify({ type: "input", data: "\u001b[B", beat: 1 }));
  await until(() => rowsIn(path, "select used_ms from session where bot = 3").flat()[0] !== null);
  await within(90_000, () => states(path)[0] === "finished");
  await new Promise((resolve) => setTimeout(resolve, 6000));
  const after = terminals();
  assert.deepEqual(after.slice(0, 3), before);
  assert.deepEqual(after.slice(3).map((row) => [(row as readonly unknown[])[0], (row as readonly unknown[])[3]]), [[1, beforeOf(1)[3]]]);
  assert.deepEqual([states(path), statesOf(server)], [["finished", "arrived", "arrived"], ["ready", "asking", "asking"]]);
  assert.deepEqual([received("maple", "from="), received("maple", "The last turn ended"), received("biscuit", "from="), received("pebble", "from=")], [2, 1, 1, 1]);
  // They ask at the same time, and the Inbox puts the oldest question first.
  const questions = server.states.at(-1)?.inbox?.lines.flatMap((line) => (line.kind === "question" ? [{ bot: line.bot, hasEnded: line.limit?.hasEnded }] : [])) ?? [];
  assert.deepEqual(questions.toSorted((one, other) => one.bot - other.bot), [{ bot: 2, hasEnded: true }, { bot: 3, hasEnded: true }]);
});
