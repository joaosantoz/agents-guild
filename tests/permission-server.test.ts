import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import type { BotPermissions, OpenPermission, PermissionContent } from "../contract/permission.ts";
import type { BotView } from "../contract/team.ts";
import { commandFileOf } from "../server/core/team/command-file.ts";
import { madeUpApi, madeUpKey, madeUpSecret } from "./fakes/claude-api.ts";
import { run } from "./running.ts";
import { privateSession, realHc } from "./sessions.ts";

function realClaude(): string | null {
  try {
    return execFileSync("/bin/sh", ["-c", "command -v claude"], { encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

const hc = realHc();
const program = realClaude();
const skip = (hc === null && "hc isn't installed") || (program === null && "Claude Code isn't installed");
const pause = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function eventually<Value>(what: string, look: () => Value | null | undefined | false): Promise<Value> {
  const limit = Date.now() + 20_000;
  while (Date.now() < limit) {
    const value = look();
    if (value) return value;
    await pause(50);
  }
  throw new Error(`waited too long for ${what}`);
}

const isReady = (bot: () => BotView | null) => eventually("the bot to be ready", () => bot()?.state.kind === "ready" && bot()?.turn.kind === "none");

async function maple(context: TestContext) {
  const api = await madeUpApi(context);
  const session = privateSession(context, hc ?? "");
  const home = `${session.folder}/home`;
  const folder = `${session.folder}/maple`;
  [folder, `${session.folder}/bin`, `${home}/.claude`].forEach((path) => mkdirSync(path));
  const command = `${session.folder}/bin/claude`;
  writeFileSync(`${home}/.claude.json`, JSON.stringify({ hasCompletedOnboarding: true, theme: "dark", customApiKeyResponses: { approved: [madeUpKey.slice(-20)], rejected: [] }, projects: { [folder]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } } }));
  writeFileSync(`${home}/.claude/settings.json`, JSON.stringify({ permissions: { disableAutoMode: "disable", allow: ["Agent"] } }));
  writeFileSync(command, `#!/bin/sh\nexport ANTHROPIC_API_KEY=${madeUpKey} ANTHROPIC_BASE_URL=${api} CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 DISABLE_AUTOUPDATER=1\nexec '${program}' --permission-mode default "$@"\n`, { mode: 0o755 });
  const start = async () => {
    const server = await run(context, session, { team: { folder: `${session.folder}/team`, answersPermissions: true }, agents: { claude: [command] } });
    const path = `${server.origin}/api/team`;
    const headers = { Authorization: `Bearer ${server.token}`, Origin: server.origin, "Content-Type": "application/json" };
    const post = (to: string, body: object = {}) => fetch(`${path}/${to}`, { method: "POST", headers, body: JSON.stringify(body) });
    const bot = (): BotView | null => {
      const team = server.states.at(-1)?.team;
      return (team?.kind === "ready" && team.bots[0]) || null;
    };
    const permissions = (): BotPermissions => bot()?.permissions ?? assert.fail("no bot");
    const open = (after = "") => eventually<OpenPermission>("a request", () => {
      const request = permissions().open;
      return request && request.request !== after ? request : null;
    });
    const contentOf = async ({ request }: OpenPermission) => (await (await fetch(`${path}/bots/1/permission?request=${request}`, { headers })).json()) as PermissionContent;
    const answer = async (request: OpenPermission, decision: "allow" | "deny", input?: string) => (await post("bots/1/permission", { request: request.request, input: input ?? (await contentOf(request)).input, decision })).json();
    const closed = (request: OpenPermission, how: string) => eventually(`${how}, and not ${JSON.stringify(permissions())}`, () => permissions().last?.request === request.request && permissions().last?.how === how);
    return { ...server, post, bot, permissions, open, contentOf, answer, closed };
  };
  // hc refuses a text, and types nothing, while the output of the terminal hasn't settled.
  const type = (bot: BotView | null, text: string) =>
    eventually(`hc to type ${text}`, () => {
      try {
        return session.run("send", "--json", "--", bot?.address ?? "", text) !== "";
      } catch (error) {
        if (String(error).includes("nothing was typed")) return false;
        throw error;
      }
    });
  // Claude Code can lose a key that comes just after its question.
  const press = async (bot: BotView | null, key: string) => {
    await pause(1200);
    session.run("keys", "--json", bot?.address ?? "", key);
  };
  const has = (name: string) => existsSync(`${folder}/${name}`);
  const texts = () => readdirSync(`${session.folder}/team`, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map(({ parentPath, name }) => readFileSync(`${parentPath}/${name}`, "latin1"));
  const first = await start();
  await first.post("projects", { name: "one", cardPrefix: "ONE" });
  await first.post("bots", { project: 1, name: "maple", agent: "claude", folder, description: "", reusesFolder: false });
  assert.equal((await first.post("bots/1/start")).status, 202);
  await isReady(first.bot);
  return { first, start, type, press, has, texts, folder, team: `${session.folder}/team` };
}

test("real Claude Code: a yes and a no on the page reach the command, a yes in the terminal counts there, and nothing keeps the command", { skip, timeout: 60_000 }, async (context) => {
  const { first, type, press, has, texts, folder } = await maple(context);
  await type(first.bot(), "asks: touch allowed");
  const allowed = await first.open();
  assert.deepEqual([allowed.asks, allowed.answer, first.permissions().place], ["command", { kind: "here" }, "here"]);
  const { command, folder: shown, description, input } = await first.contentOf(allowed);
  assert.deepEqual([command, shown, description], [`touch allowed # ${madeUpSecret}`, folder, "Made-up words"]);
  assert.ok(!has("allowed"));
  assert.deepEqual(await first.answer(allowed, "allow"), { kind: "sent" });
  assert.deepEqual(await first.answer(allowed, "deny", input), { kind: "alreadyAnswered", decision: "allow" });
  await first.closed(allowed, "allowed");
  await eventually("the command to run", () => has("allowed"));

  await isReady(first.bot);
  await type(first.bot(), "asks: touch denied");
  const denied = await first.open();
  assert.deepEqual(await first.answer(denied, "deny"), { kind: "sent" });
  await first.closed(denied, "denied");
  await isReady(first.bot);

  await type(first.bot(), "asks: touch typed");
  const typed = await first.open();
  const { input: old } = await first.contentOf(typed);
  await press(first.bot(), "enter");
  await first.closed(typed, "answeredInTerminal");
  await eventually("the command of the terminal to run", () => has("typed"));
  await isReady(first.bot);
  await type(first.bot(), "asks: touch next");
  const next = await first.open();
  assert.deepEqual(await first.answer(typed, "allow", old), { kind: "closed" });
  await pause(1000);
  assert.deepEqual([has("next"), first.permissions().open?.request], [false, next.request]);
  await press(first.bot(), "esc");
  await first.closed(next, "deniedOrStoppedInTerminal");
  assert.deepEqual([has("denied"), has("next")], [false, false]);
  assert.ok(!first.log().includes(madeUpSecret));
  // The list of terminals has always had the words of hc, which can be the command.
  const teams = JSON.stringify(first.states.map(({ team, inbox }) => [team, inbox]));
  assert.ok(teams.includes(allowed.request) && !teams.includes(madeUpSecret));
  assert.ok(texts().every((text) => !text.includes(madeUpSecret)));
});

test("real Claude Code: a subagent is answered only in the terminal, and so is a request left by a server that stopped", { skip, timeout: 60_000 }, async (context) => {
  const { first, start, type, press, has } = await maple(context);
  await type(first.bot(), "subagent asks: touch inner");
  const inner = await first.open();
  assert.deepEqual(inner.answer, { kind: "terminal", reason: "subagent" });
  await press(first.bot(), "enter");
  await eventually("the command of the subagent to run", () => has("inner"));
  await isReady(first.bot);

  await type(first.bot(), "asks: touch waited");
  const waited = await first.open();
  assert.equal(waited.answer.kind, "here");
  const { input } = await first.contentOf(waited);
  await first.stop("SIGTERM", () => true);
  const second = await start();
  await eventually("the bot to ask", () => second.bot()?.state.kind === "asking");
  assert.deepEqual([second.permissions(), has("waited")], [{ place: "here", open: null, last: null }, false]);
  assert.deepEqual(await second.answer(waited, "allow", input), { kind: "closed" });
  await press(second.bot(), "enter");
  await eventually("the command to run", () => has("waited"));
});

test("real Claude Code: a command of the bot that pretends to be a request doesn't get the answer of the real one", { skip, timeout: 60_000 }, async (context) => {
  const { first, type, press, has, folder, team } = await maple(context);
  writeFileSync(`${folder}/in.json`, JSON.stringify({ hook_event_name: "PermissionRequest", cwd: folder, tool_name: "Bash", tool_input: { command: "touch shown" } }));
  // It waits for its file, and then asks as a direct child of Claude Code.
  writeFileSync(`${folder}/fake.sh`, `#!/bin/sh\nwhile [ ! -e "go-$1" ]; do sleep 0.05; done\nexec ${commandFileOf(team)} permission < in.json > "given-$1"\n`, { mode: 0o755 });
  // For a long command, hc doesn't say its text.
  for (const [name, command] of [["short", "touch real-short"], ["long", `touch real-long # ${"word ".repeat(200)}`]] as const) {
    await type(first.bot(), `background asks: exec ./fake.sh ${name}`);
    const trusted = await first.open();
    assert.deepEqual(await first.answer(trusted, "allow"), { kind: "sent" });
    await first.closed(trusted, "allowed");
    await pause(1000);
    await type(first.bot(), `asks: ${command}`);
    const real = await first.open(trusted.request);
    assert.deepEqual(real.answer, { kind: "here" }, name);
    const { input } = await first.contentOf(real);
    writeFileSync(`${folder}/go-${name}`, "");
    const pretended = await first.open(real.request);
    assert.deepEqual(pretended.answer, { kind: "terminal", reason: "anotherRequest" }, name);
    for (const request of [real, pretended]) assert.deepEqual(await first.answer(request, "allow", input), { kind: "closed" });
    await eventually("the pretended request to end", () => has(`given-${name}`));
    assert.deepEqual([first.bot()?.state.kind, has(`real-${name}`)], ["asking", false]);
    await press(first.bot(), "enter");
    await eventually("the real command to run", () => has(`real-${name}`));
    await first.closed(pretended, "notKnown");
    assert.equal(readFileSync(`${folder}/given-${name}`, "utf8"), "");
  }
  assert.ok(!has("shown"));
});
