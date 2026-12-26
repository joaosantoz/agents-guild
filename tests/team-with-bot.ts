import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import type { TestContext } from "node:test";
import { labels } from "../server/core/agents/view.ts";
import { run } from "./running.ts";
import { fakeSession, until } from "./sessions.ts";
import { rowsIn, writeIn } from "./team-folders.ts";

// The whole server with a false hc, and one bot whose terminal runs the process `processId`.
export async function teamWithBot(context: TestContext, processId = 100) {
  const session = fakeSession(context);
  const folder = `${session.folder}/team`;
  const configuration = { agents: { claude: ["/usr/bin/true"] }, team: { folder } };
  const first = await run(context, session, configuration);
  await until(() => first.states.at(-1)?.terminals === "connected");
  await first.stop("SIGTERM");
  mkdirSync(`${session.folder}/maple`);
  const created = Date.now();
  const path = `${folder}/team.db`;
  writeIn(path, `insert into project (name, card_prefix) values ('garden', 'GARDEN'); insert into bot (project, name, agent, folder, created_ms, is_on) values (1, 'maple', 'claude', '${session.folder}/maple', 1, 1); insert into session (id, bot, opened_ms, address, terminal_created_ms, was_ready) values (1, 1, ${created}, 't1', ${created}, 1)`);
  const team = String(rowsIn(path, "select id from team").flat()[0]);
  const program = `${session.folder}/program`;
  writeFileSync(program, `#!/bin/sh\nif [ "$1" = attach ]; then stty raw -echo; printf ready; exec cat; fi\nexec '${session.folder}/hc' "$@"\n`, { mode: 0o700 });
  const event = (type: string, data: object) => appendFileSync(`${session.folder}/events`, `${JSON.stringify({ type, terminal: "t1", data })}\n`);
  event("created", { address: "t1", state: "live", argv: ["/usr/bin/true"], created_ms: created, cwd: `${session.folder}/maple`, keep: false, labels: { [labels.team]: team, [labels.session]: "1" }, name: "maple", pid: processId, reported: true, status: { state: "idle", app: "claude" }, status_ms: created, title: "", turn: 1 });
  const server = await run(context, session, { ...configuration, hc: program });
  await until(() => server.states.at(-1)?.terminals === "connected");
  return { folder, path, created, server };
}
