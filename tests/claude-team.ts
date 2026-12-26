import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import type { TestContext } from "node:test";
import { createClaude } from "../server/adapters/claude/agent.ts";
import { createClaudeBackground } from "../server/adapters/claude/background.ts";
import { createClaudeModels } from "../server/adapters/claude/models.ts";
import { createClaudeRest } from "../server/adapters/claude/rest.ts";
import { createClaudeOldConversations } from "../server/adapters/claude/old-conversations.ts";
import { createClaudeConversations } from "../server/adapters/claude/conversations.ts";
import { createFolders } from "../server/adapters/files/folders.ts";
import { createTerminals } from "../server/adapters/hc/terminals.ts";
import { createProcesses } from "../server/adapters/ps/processes.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { AcceptedWorks } from "../server/core/ports/models.ts";
import type { Terminal } from "../server/core/ports/terminals.ts";
import { followBackground } from "../server/core/team/background.ts";
import { createDelivering } from "../server/core/team/delivering.ts";
import { createOpeningMenus } from "../server/core/team/opening-menus.ts";
import { createModelChanges } from "../server/core/team/model-changes.ts";
import { turnOfBot } from "../server/core/team/bot-turn.ts";
import { createSaid } from "../server/core/team/said.ts";
import { createSessions } from "../server/core/team/sessions.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { madeUpApi, madeUpKey } from "./fakes/claude-api.ts";
import { privateSession, realHc } from "./sessions.ts";
import { createImageRules } from "../server/core/team/images-text.ts";
import { rowsIn } from "./team-folders.ts";

function realClaude(): string | null {
  try {
    return execFileSync("/bin/sh", ["-c", "command -v claude"], { encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

export const hc = realHc();

export const program = realClaude();

export const skip = (hc === null && "hc isn't installed") || (program === null && "Claude Code isn't installed");

export const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

export const pause = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

export async function eventually<Value>(what: string, look: () => Promise<Value | null>): Promise<Value> {
  const limit = Date.now() + 20_000;
  while (Date.now() < limit) {
    const value = await look();
    if (value !== null) return value;
    await pause(100);
  }
  throw new Error(`waited too long for ${what}`);
}

export const refusedModel = "claude-haiku-5-5";

export async function claudeTeam(context: TestContext, commandIn?: (home: string) => string, moreWords: readonly string[] = []) {
  const api = await madeUpApi(context, new Set([refusedModel]));
  const session = privateSession(context, hc ?? "");
  const home = `${session.folder}/home`;
  const folder = `${session.folder}/ant`;
  mkdirSync(folder);
  mkdirSync(`${session.folder}/bin`);
  const command = `${session.folder}/bin/claude`;
  writeFileSync(`${home}/.claude.json`, JSON.stringify({ hasCompletedOnboarding: true, theme: "dark", customApiKeyResponses: { approved: [madeUpKey.slice(-20)], rejected: [] }, projects: { [folder]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } } }));
  writeFileSync(command, `#!/bin/sh\nexport ANTHROPIC_API_KEY=${madeUpKey} ANTHROPIC_BASE_URL=${api} CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 DISABLE_AUTOUPDATER=1\nexec ${quoted(program ?? "")} "$@"\n`, { mode: 0o755 });

  const team = await openTeam({ rules: deliveryRules, folder: `${session.folder}/team`, now: Date.now });
  context.after(team.close);
  team.store.createProject({ name: "one", cardPrefix: "ONE" });
  assert.equal(team.store.createBot({ project: 1, name: "ant", agent: "claude", folder, description: "", reusesFolder: false }, Date.now()).kind, "created");
  const terminals = createTerminals(session.options);
  const agent = createClaude([command, ...moreWords]);
  const conversations = createClaudeConversations(home);
  mkdirSync(`${home}/.claude`);
  writeFileSync(`${home}/.claude/settings.json`, JSON.stringify({ permissions: { disableAutoMode: "disable", allow: ["Bash(sleep:*)", "Bash(* card result *)", "Bash(* message biscuit *)", "Agent"] } }));
  const programs = new Map([["claude", { agent, conversations, oldConversations: createClaudeOldConversations(home, createProcesses().startOf), background: createClaudeBackground(home), rest: createClaudeRest(home), models: createClaudeModels([command], { ...process.env, HOME: home }) }]]);
  const said = createSaid({ store: team.said, sentWith: team.queue.sentWith, imagesOf: team.queue.imagesOf });
  const background = followBackground({
    store: team.background, said, programs, now: Date.now, onChange: () => undefined, onError: (_bot, error) => assert.fail(String(error)),
    after: (_milliseconds, run) => {
      const timer = setTimeout(run, 200);
      return () => clearTimeout(timer);
    },
  });
  // The session ends these before it deletes its folder. A context.after of this test would run later.
  session.servers.push(background.stop);
  const works = () => {
    const view = background.viewOf(1, team.sessions.bot(1)?.session?.id ?? null);
    return view.kind === "known" ? view.works.map(({ name }) => name) : view.kind;
  };
  const turn = async () => {
    const open = team.sessions.bot(1)?.session?.id ?? null;
    return turnOfBot(open !== null, await terminal(), background.stepOf(1, open));
  };
  const sessions = createSessions({ background, imagesOf: createImageRules(team.botImagesFolder, ["claude"]).folderOf, team: team.id, store: team.store, sessions: team.sessions, models: team.models, terminals, folders: createFolders(), ...(commandIn && { command: commandIn(home) }), agents: [agent], programs, now: Date.now, newConversation: randomUUID });
  const terminal = async (): Promise<Terminal | null> => {
    const known = team.sessions.bot(1)?.session?.terminal;
    return known ? terminals.read(known.address) : null;
  };
  const ready = () => eventually("the bot to be ready", async () => {
    const now = await terminal();
    return now && sessions.stateOf(1, now)?.kind === "ready" && now.status?.state !== "working" ? now : null;
  });
  const typeIn = ({ session: { address } }: Terminal, text: string) => void session.run("send", "--json", "--", address.terminal, text);
  const type = async (text: string) => typeIn(await ready(), text);
  // With a command in the background, hc shows the agent as working until the command ends.
  const typeWhileItWorks = async (text: string) => typeIn((await terminal()) ?? assert.fail("no terminal"), text);
  const send = async (mark: string, words = "hello", write = type) => {
    await write(`<guild id="${mark}" from="user">\n${words}\n</guild>`);
    return eventually(`the message ${mark}`, () => sessions.followConversation(1, mark, 0));
  };
  const written = () => readdirSync(`${home}/.claude/projects/${folder.replace(/[^a-zA-Z0-9]/g, "-")}`).filter((name) => name.endsWith(".jsonl"));
  const textOf = (conversation: string) => readFileSync(`${home}/.claude/projects/${folder.replace(/[^a-zA-Z0-9]/g, "-")}/${conversation}.jsonl`, "utf8");
  const pidOf = ({ session: { address } }: Terminal) => Number(JSON.parse(session.run("get", "--json", address.terminal)).pid);
  const entriesOf = async (conversation: string) => (await conversations.read(folder, conversation, null)).entries;
  const startQueue = () => {
    const delivering = createDelivering({
      team: team.id, live: sessions, programs, sessions: team.sessions, queue: team.queue, terminals, folders: createFolders(),
      boxOf: () => ({ wasStopped: false, hasTypedText: false, uses: 0 }), isAtRest: background.isAtRest, lookForRest: background.lookForRest,
      now: Date.now, newMark: () => randomUUID().slice(0, 12), onError: (_bot, error) => assert.fail(String(error)),
      menus: createOpeningMenus(Date.now),
      box: { released: () => assert.fail("no Stop here"), held: () => assert.fail("no Stop here") },
      after: (milliseconds, run) => {
        const timer = setTimeout(run, milliseconds);
        return () => clearTimeout(timer);
      },
    });
    const looks = setInterval(() => delivering.look(1), 300);
    session.servers.push(() => {
      clearInterval(looks);
      return delivering.stop();
    });
    return { write: (text: string, images: readonly string[] = []) => team.queue.saveUserMessage({ project: 1, to: [1], text, images, seenBy: ["claude"] }, Date.now()) };
  };
  const answers = () => rowsIn(`${session.folder}/team/team.db`, "select state || ': ' || coalesce((select text from message where message.id = delivery.answer), '') from delivery order by id").flat();
  // The parts of the server that change a model, as in main.ts. One reading of hc each 200 ms stands for its notices.
  const startModels = async () => {
    let listed: readonly Terminal[] = [];
    const read = async () => void (listed = await terminals.list());
    await read();
    const reads = setInterval(() => void read().catch(() => undefined), 200);
    const settled: number[] = [];
    const models = createModelChanges({
      models: team.models, sessions: team.sessions, live: sessions, programs, background, terminals, listed: () => listed, boxOf: () => ({ wasStopped: false, hasTypedText: false, uses: 0 }), now: Date.now,
      onChange: () => undefined, onSettled: (bot) => void settled.push(bot), onError: (_bot, error) => assert.fail(String(error)),
      after: (milliseconds, run) => {
        const timer = setTimeout(run, milliseconds);
        return () => clearTimeout(timer);
      },
    });
    models.start();
    session.servers.push(async () => {
      clearInterval(reads);
      models.stop();
    });
    const change = (model: string, effort: string, accepts: AcceptedWorks = { kind: "wait" }) => {
      const asked = models.change(1, { request: randomUUID(), to: { model, effort }, accepts });
      return asked.kind === "saved" ? asked.change : assert.fail(asked.kind);
    };
    const reaches = (kind: string) => eventually(`the change to be ${kind}`, async () => {
      const view = models.viewOf(1);
      return view?.change?.kind === kind ? view : null;
    });
    const uses = (model: string, effort: string) => eventually(`an answer of ${model}, and not ${JSON.stringify(models.viewOf(1)?.now)}`, async () => {
      const present = models.viewOf(1)?.now;
      return present?.kind === "answered" && present.model === model && present.effort === effort ? true : null;
    });
    return { models, change, reaches, uses };
  };
  return { agent, home, startModels, folder, startQueue, answers, sessions, team, terminals, terminal, ready, typeIn, type, typeWhileItWorks, send, written, textOf, entriesOf, pidOf, background, works, said, turn };
}
