import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import type { BotModel, ModelOptionsAnswer } from "../contract/model.ts";
import { endLeftovers, run } from "./running.ts";
import { privateSession, realHc, type Session, until } from "./sessions.ts";
import { rowsIn, writeIn } from "./team-folders.ts";

const hc = realHc();
const opus = { model: "claude-opus-5-6", effort: "high" };
const answer = JSON.stringify({ type: "result", is_error: false, result: "ok", modelUsage: { [opus.model]: {} } });

async function server(context: TestContext, session: Session) {
  const { folder } = session;
  const home = `${folder}/home`;
  [home, `${folder}/ant`, `${folder}/bin`].forEach((path) => mkdirSync(path, { recursive: true }));
  // With the file "hold", a new terminal doesn't get ready.
  writeFileSync(`${folder}/bin/claude`, `#!/bin/sh\nif [ "$1" = -p ]; then echo '${answer}'; exit; fi\nwhile [ -e '${folder}/hold' ]; do sleep 0.05; done\nprintf '\\033]7501;state=idle:app=claude-code\\033\\\\'\nexec sleep 60\n`);
  chmodSync(`${folder}/bin/claude`, 0o700);
  const configured = { ...session, options: { ...session.options, environment: { ...session.options.environment, HOME: home } } };
  const start = async () => {
    const started = await run(context, configured, { team: { folder: `${folder}/team` }, agents: { claude: [`${folder}/bin/claude`] } });
    const headers = { Authorization: `Bearer ${started.token}`, Origin: started.origin, "Content-Type": "application/json" };
    const post = async (path: string, body: object = {}) => (await fetch(`${started.origin}/api/team/${path}`, { method: "POST", headers, body: JSON.stringify(body) })).status;
    const get = async (path: string) => (await fetch(`${started.origin}/api/team/${path}`, { headers })).json();
    const model = (): BotModel | null => {
      const team = started.states.at(-1)?.team;
      return (team?.kind === "ready" && team.bots[0]?.model) || null;
    };
    await until(() => started.states.at(-1)?.terminals === "connected");
    // The reader of the events outlives a server that is killed, so the test ends it by its number.
    const crash = async () => {
      let events = 0;
      await until(() => (events = started.eventsPid()) !== 0);
      const exited = once(started.child, "exit");
      started.child.kill("SIGKILL");
      await exited;
      await endLeftovers([events], 0);
    };
    return { ...started, post, get, model, crash };
  };
  const path = `${folder}/team/team.db`;
  return { start, path, hold: () => writeFileSync(`${folder}/hold`, ""), release: () => existsSync(`${folder}/hold`) && rmSync(`${folder}/hold`), folder };
}

test("real hc: a server that is killed during a change goes on with it, with one terminal and the bot on", { skip: hc === null && "hc isn't installed", timeout: 60_000 }, async (context) => {
  const { start, path, folder, hold, release } = await server(context, privateSession(context, hc ?? ""));
  const ask = { request: randomUUID(), ...opus, background: { kind: "wait" } };
  const first = await start();
  await first.post("projects", { name: "one", cardPrefix: "ONE" });
  await first.post("bots", { project: 1, name: "ant", agent: "claude", folder: `${folder}/ant`, description: "", reusesFolder: false });
  assert.equal(await first.post("bots/1/start"), 202);
  await until(() => first.model()?.case.kind === "free");
  const { options, present } = (await first.get("bots/1/models")) as ModelOptionsAnswer;
  assert.deepEqual([options.some(({ model }) => model === opus.model), present], [true, null]);
  hold();
  assert.equal(await first.post("bots/1/model", ask), 202);
  const states = () => rowsIn(path, "select state from model_change order by id").flat();
  await until(() => states()[0] === "opening" && rowsIn(path, "select 1 from session where id = 2 and address is not null").length === 1);
  assert.equal(await first.post("bots/1/stop"), 409);
  await first.crash();
  release();

  const second = await start();
  await until(() => states()[0] === "done");
  assert.deepEqual(rowsIn(path, "select count(*), sum(ended_ms is null) from session"), [[2, 1]]);
  await second.crash();
  writeIn(path, `insert into model_change (bot, request, model, effort, accepts, state, closes, asked_ms, step_ms) values (1, '${randomUUID()}', 'claude-sonnet-5-6', 'low', 'wait', 'closing', 2, ${Date.now()}, ${Date.now()})`);

  const third = await start();
  await until(() => states()[1] === "done");
  assert.deepEqual(rowsIn(path, "select count(*), sum(ended_ms is null) from session"), [[3, 1]]);
  assert.deepEqual(rowsIn(path, "select is_on, off_reason, model from bot"), [[1, null, "claude-sonnet-5-6"]]);
  assert.equal(await third.post("bots/1/stop"), 202);
});
