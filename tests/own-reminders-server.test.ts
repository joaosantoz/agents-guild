import assert from "node:assert/strict";
import test from "node:test";
import { start } from "./command-team.ts";
import { until } from "./sessions.ts";
import { rowsIn, writeIn } from "./team-folders.ts";
import { teamWithBot } from "./team-with-bot.ts";

test("a bot sets a reminder with its command, the page sees it and cancels it, and one that is due becomes a message", async (context) => {
  // The command that this test runs is a child of the program of the terminal.
  const { folder, path, server } = await teamWithBot(context, process.pid);
  const waiting = () => {
    const team = server.states.at(-1)?.team;
    return team && "bots" in team ? team.bots[0]?.reminders : undefined;
  };
  const guild = (...words: readonly string[]) => start(folder, ["reminder", ...words]).result;
  const [first, second] = [await guild("add", "15", "to cancel"), await guild("add", "20", "to arrive")];
  assert.deepEqual([first.code, second.code], [0, 0], first.errors);
  assert.match(first.output, /^Reminder 1 is saved\. It arrives as a message at /);
  await until(() => waiting()?.length === 2);
  assert.deepEqual(waiting()?.map(({ id, text }) => [id, text]), [[1, "to cancel"], [2, "to arrive"]]);

  const response = await fetch(`${server.origin}/api/team/bots/1/reminders/1/cancel`, { method: "POST", headers: { Origin: server.origin, Authorization: `Bearer ${server.token}`, "Content-Type": "application/json" }, body: "{}" });
  assert.deepEqual([response.status, await response.json()], [200, { kind: "cancelled" }]);
  await until(() => waiting()?.length === 1);

  // The next command also looks at what is due.
  writeIn(path, "update own_reminder set set_ms = 1, due_ms = 2 where id = 2");
  assert.equal((await guild("add", "30", "later")).code, 0);
  assert.deepEqual(rowsIn(path, "select reminder, author from message where reminder is not null"), [[2, "app"]]);
  await until(() => waiting()?.map(({ id }) => id).join() === "3");
});
