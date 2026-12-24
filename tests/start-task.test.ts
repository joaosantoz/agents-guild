import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import type { ErrorAnswer, NewTaskAnswer } from "../contract/requests.ts";
import { createRepository } from "./repositories.ts";
import { run } from "./running.ts";
import { fakeSession, privateSession, realHc, type Session, until } from "./sessions.ts";

const hc = realHc();
const prompt = "SECRET it's \"quoted\"; $(touch executed)\nline é ⛬";
const sessions: readonly { readonly name: string; readonly skip: string | false; readonly start: (context: TestContext) => Session }[] = [
  { name: "false hc", skip: false, start: fakeSession },
  { name: "real hc", skip: hc === null && "hc isn't installed", start: (context) => privateSession(context, hc ?? "") },
];

async function fixture(context: TestContext, session: Session) {
  const repository = createRepository(session.folder);
  const trees = `${session.folder}/trees`;
  writeFileSync(`${session.folder}/droid`, `#!/bin/sh\nprintf '%s' "$1" > received\nexec sleep 60\n`);
  chmodSync(`${session.folder}/droid`, 0o700);
  const server = await run(context, session, { repositories: [{ name: "example", path: repository.path, worktreeRoot: trees, defaultBase: "main" }] });
  const headers = { Authorization: `Bearer ${server.token}`, Origin: server.origin, "Content-Type": "application/json" };
  const get = (path: string) => fetch(`${server.origin}${path}`, { headers });
  const start = async (changes: object) => {
    const body = JSON.stringify({ id: randomUUID(), machine: null, repository: "example", baseReference: "main", branch: "a", agent: "droid", prompt, ...changes });
    const response = await fetch(`${server.origin}/api/tasks`, { method: "POST", headers, body });
    const answer: NewTaskAnswer & ErrorAnswer = JSON.parse(await response.text());
    return { status: response.status, answer };
  };
  const agents = () => server.states.at(-1)?.agents ?? [];
  return { ...server, repository, trees, get, start, agents };
}

sessions.forEach(({ name, skip, start: startSession }) => {
  test(`${name}: two tasks at the same time get their own branch, folder and agent, and a repeated request gets no other`, { skip }, async (context) => {
    const session = startSession(context);
    const { repository, trees, start, agents, log } = await fixture(context, session);
    const id = randomUUID();
    const [first, repeated, second] = await Promise.all([start({ id, branch: "fix/a" }), start({ id, branch: "fix/a" }), start({ branch: "b" })]);
    assert.deepEqual([first.status, second.status, repeated], [201, 201, first]);
    assert.deepEqual([first.answer.worktreePath, second.answer.worktreePath], [`${trees}/fix-a`, `${trees}/b`]);
    await until(() => agents().length === 2);
    assert.deepEqual(agents().map(({ branch }) => branch).toSorted(), ["b", "fix/a"]);
    assert.ok(agents().every(({ repository: label, noMessageBoxBecause }) => label === "example" && noMessageBoxBecause === null));
    assert.equal(repository.git("worktree", "list").split("\n").length, 3);
    if (name === "real hc") {
      await until(() => existsSync(`${trees}/fix-a/received`) && readFileSync(`${trees}/fix-a/received`, "utf8") !== "");
      assert.equal(readFileSync(`${trees}/fix-a/received`, "utf8"), prompt);
      assert.equal(existsSync(`${trees}/fix-a/executed`), false);
    }
    assert.equal((await start({ id, branch: "c" })).status, 409);
    assert.match((await start({ branch: "fix-a" })).answer.error.message, /use the same folder/);
    await until(() => log().includes("POST /api/tasks 409"));
    assert.ok(!log().includes("SECRET") && !log().includes(session.folder));
  });
});

test("real hc: an agent that can't start leaves its worktree, and the answer has the path", { skip: hc === null && "hc isn't installed" }, async (context) => {
  const session = privateSession(context, hc ?? "");
  const { repository, trees, start } = await fixture(context, session);
  chmodSync(`${session.folder}/droid`, 0o600);
  const { status, answer } = await start({});
  assert.deepEqual([status, answer.error.worktreePath, answer.error.isUnconfirmed], [502, `${trees}/a`, undefined]);
  assert.match(answer.error.message, /agent didn't start\. The worktree was kept/);
  assert.equal(readFileSync(`${trees}/a/file`, "utf8"), "example");
  assert.ok(repository.git("branch", "--list", "a").includes("a"));
  assert.match((await start({})).answer.error.message, /already exists, in the worktree/);
});

test("the options have names and no paths, and need the token like every other route", async (context) => {
  const session = fakeSession(context);
  const { origin, get, repository, start, log } = await fixture(context, session);
  assert.deepEqual(await (await get("/api/tasks/options")).json(), { runsOnThisComputer: true, repositories: [{ name: "example", defaultBase: "main" }], agents: ["droid"] });
  assert.equal((await fetch(`${origin}/api/tasks/options`)).status, 401);
  assert.equal((await fetch(`${origin}/api/tasks`, { method: "POST", headers: { Origin: origin } })).status, 401);
  assert.ok((await (await get("/api/repositories/example/base?reference=main")).text()).includes(repository.git("rev-parse", "HEAD")));
  assert.equal((await get("/api/repositories/example/base?reference=missing")).status, 404);
  for (const wrong of [{ id: "x" }, { machine: 1 }, { branch: null }, { prompt: ["a"] }]) assert.equal((await start(wrong)).status, 400);
  assert.ok(!log().includes(repository.path));
});
