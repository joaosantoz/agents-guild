import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import test from "node:test";
import { request, skip, states, statesOf, teamOf, within } from "./queue-team.ts";
import { rowsIn } from "./team-folders.ts";

type Team = Awaited<ReturnType<typeof teamOf>>;

async function openAgain({ server }: Team, bot: number): Promise<void> {
  await server.post(`bots/${bot}/stop`);
  await within(20_000, () => statesOf(server)[bot - 1] === "off");
  await server.post(`bots/${bot}/start`);
  await within(20_000, () => statesOf(server)[bot - 1] === "ready");
}

test("real hc: a menu that the agent calls idle holds the first message, which arrives once after the answer", { skip, timeout: 90_000 }, async (context) => {
  const team = await teamOf(context, ["maple", "biscuit"]);
  const { session, folder, server, received, path } = team;
  const write = (number: number, bot: number, text: string) => server.post("messages", { request: request(number), project: 1, to: [bot], text });
  await Promise.all([write(1, 1, "first"), write(2, 2, "first")]);
  await within(20_000, () => states(path).every((state) => state === "finished"));

  writeFileSync(`${folder}/menu`, "");
  await openAgain(team, 1);
  rmSync(`${folder}/menu`);
  await write(3, 1, "behind the menu");
  await within(20_000, () => statesOf(server)[0] === "asking");
  assert.equal(server.states.at(-1)?.inbox?.lines.some((line) => line.kind === "question" && line.bot === 1), true);
  await new Promise((resolve) => setTimeout(resolve, 6000));
  assert.deepEqual([states(path)[2], existsSync(`${folder}/typed-in-menu`), received("maple", "behind the menu")], ["waiting", false, 0]);

  const address = String(rowsIn(path, "select address from session where bot = 1 and ended_ms is null").flat()[0]);
  session.run("keys", "--json", address, "enter");
  await within(20_000, () => states(path)[2] === "finished");
  assert.deepEqual([readFileSync(`${folder}/typed-in-menu`, "utf8"), received("maple", "behind the menu"), statesOf(server)[0]], ["\r", 1, "ready"]);

  await openAgain(team, 2);
  await write(4, 2, "without a menu");
  await within(20_000, () => states(path)[3] === "finished");
  assert.equal(received("biscuit", "without a menu"), 1);
});
