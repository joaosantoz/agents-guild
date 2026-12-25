import assert from "node:assert/strict";
import { chmodSync, existsSync, writeFileSync } from "node:fs";
import test from "node:test";
import { until } from "./sessions.ts";
import { rowsIn } from "./team-folders.ts";
import { askAll, hc, serve, skip, states, statesOf, teamOf, withLateClock, within } from "./queue-team.ts";

test("real hc: a server killed between the saved intention and the close leaves the question open", { skip, timeout: 240_000 }, async (context) => {
  const { session, folder, server, received, path } = await teamOf(context, ["maple"], (given) => {
    withLateClock(given);
    writeFileSync(`${given.folder}/slow-hc`, `#!/bin/sh\nif [ "$1" = kill ] && [ ! -e ${given.folder}/released ]; then\n  : > ${given.folder}/asked\n  while [ ! -e ${given.folder}/released ] && [ -d ${given.folder} ]; do sleep 0.1; done\n  exit 1\nfi\nexec '${hc ?? ""}' "$@"\n`);
    chmodSync(`${given.folder}/slow-hc`, 0o700);
    return { hc: `${given.folder}/slow-hc` };
  });
  await askAll(server, ["work until the question"]);
  await within(90_000, () => existsSync(`${folder}/asked`));
  assert.deepEqual(rowsIn(path, "select state, limit_closing from delivery"), [["arrived", "closing"]]);
  server.child.kill("SIGKILL");
  await until(() => server.child.signalCode !== null);
  writeFileSync(`${folder}/released`, "");
  withLateClock(session);
  const again = await serve(context, session);
  await until(() => rowsIn(path, "select limit_closing from delivery").flat()[0] === "left");
  // The hour passed already, so this is longer than the wait that a new server begins.
  await new Promise((resolve) => setTimeout(resolve, 65_000));
  assert.deepEqual([statesOf(again), states(path), received("maple", "from="), rowsIn(path, "select count(*) from session").flat()], [["asking"], ["arrived"], 1, [1]]);
});
