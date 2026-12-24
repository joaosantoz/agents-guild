import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { createClaude } from "../server/adapters/claude/agent.ts";
import { createClaudeConversations } from "../server/adapters/claude/conversations.ts";
import { createFolders } from "../server/adapters/files/folders.ts";
import { createTerminals } from "../server/adapters/hc/terminals.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { Terminal } from "../server/core/ports/terminals.ts";
import { createSessions } from "../server/core/team/sessions.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { madeUpApi, madeUpKey } from "./fakes/claude-api.ts";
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
const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;
const pause = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function eventually<Value>(what: string, look: () => Promise<Value | null>): Promise<Value> {
  const limit = Date.now() + 20_000;
  while (Date.now() < limit) {
    const value = await look();
    if (value !== null) return value;
    await pause(100);
  }
  throw new Error(`waited too long for ${what}`);
}

async function claudeTeam(context: TestContext) {
  const api = await madeUpApi(context);
  const session = privateSession(context, hc ?? "");
  const home = `${session.folder}/home`;
  const folder = `${session.folder}/ana`;
  mkdirSync(folder);
  mkdirSync(`${session.folder}/bin`);
  const command = `${session.folder}/bin/claude`;
  writeFileSync(`${home}/.claude.json`, JSON.stringify({ hasCompletedOnboarding: true, theme: "dark", customApiKeyResponses: { approved: [madeUpKey.slice(-20)], rejected: [] }, projects: { [folder]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } } }));
  writeFileSync(command, `#!/bin/sh\nexport ANTHROPIC_API_KEY=${madeUpKey} ANTHROPIC_BASE_URL=${api} CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 DISABLE_AUTOUPDATER=1\nexec ${quoted(program ?? "")} "$@"\n`, { mode: 0o755 });

  const team = await openTeam({ rules: deliveryRules, folder: `${session.folder}/team`, now: Date.now });
  context.after(team.close);
  team.store.createProject({ name: "one", cardPrefix: "ONE" });
  assert.equal(team.store.createBot({ project: 1, name: "ana", agent: "claude", folder, description: "", reusesFolder: false }, Date.now()).kind, "created");
  const terminals = createTerminals(session.options);
  const agent = createClaude([command]);
  const conversations = createClaudeConversations(home);
  const sessions = createSessions({ team: team.id, store: team.store, sessions: team.sessions, terminals, folders: createFolders(), agents: [agent], programs: new Map([["claude", { agent, conversations }]]), now: Date.now, newConversation: randomUUID });
  const terminal = async (): Promise<Terminal | null> => {
    const known = team.sessions.bot(1)?.session?.terminal;
    return known ? terminals.read(known.address) : null;
  };
  const ready = () => eventually("the bot to be ready", async () => {
    const now = await terminal();
    return now && sessions.stateOf(1, now)?.kind === "ready" && now.status?.state !== "working" ? now : null;
  });
  const type = async (text: string) => {
    const { session: { address } } = await ready();
    session.run("send", "--json", "--", address.terminal, text);
  };
  const send = async (mark: string) => {
    await type(`<guild id="${mark}" from="user">\nhello\n</guild>`);
    return eventually(`the message ${mark}`, () => sessions.followConversation(1, mark, 0));
  };
  const written = () => readdirSync(`${home}/.claude/projects/${folder.replace(/[^a-zA-Z0-9]/g, "-")}`).filter((name) => name.endsWith(".jsonl"));
  const textOf = (conversation: string) => readFileSync(`${home}/.claude/projects/${folder.replace(/[^a-zA-Z0-9]/g, "-")}/${conversation}.jsonl`, "utf8");
  const pidOf = ({ session: { address } }: Terminal) => Number(JSON.parse(session.run("get", "--json", address.terminal)).pid);
  return { sessions, team, terminals, terminal, ready, type, send, written, textOf, pidOf };
}

test("real Claude Code: a bot receives /clear, is killed and returns in its last conversation", { skip, timeout: 90_000 }, async (context) => {
  const { sessions, team, terminals, terminal, ready, type, send, written, textOf, pidOf } = await claudeTeam(context);
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  const first = await send("one");
  assert.equal(first.conversation, team.sessions.lastConversation(1));
  await type("/clear");
  await pause(1500);
  const second = await send("two");
  assert.notEqual(second.conversation, first.conversation);

  const before = await ready();
  process.kill(pidOf(before), "SIGKILL");
  const after = await eventually("another terminal", async () => {
    await sessions.look(1);
    const now = await terminal();
    return now?.isLive && now.session.createdAtMilliseconds !== before.session.createdAtMilliseconds ? now : null;
  });
  assert.deepEqual(after.command.slice(1), ["--resume", second.conversation]);
  const third = await send("three");
  assert.equal(third.conversation, second.conversation);
  assert.match(textOf(second.conversation), /two[\s\S]*three/);
  assert.equal(written().length, 2);
  assert.equal((await terminals.list()).filter(({ isLive }) => isLive).length, 1);

  await type("/exit");
  await eventually("the bot to be off", async () => {
    await sessions.look(1);
    return sessions.stateOf(1, null)?.kind === "off" || null;
  });
  assert.deepEqual(sessions.stateOf(1, null), { kind: "off", reason: "terminal closed" });
  await sessions.turnOn(1);
  await ready();
  assert.equal(await sessions.turnOff(1), "turnedOff");
  assert.equal((await terminals.list()).filter(({ isLive }) => isLive).length, 0);
  assert.deepEqual(sessions.stateOf(1, null), { kind: "off", reason: null });
});
