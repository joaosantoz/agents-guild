import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { createClaude } from "../server/adapters/claude/agent.ts";
import { createDroid } from "../server/adapters/harnesses/droid/agent.ts";
import { createFolders } from "../server/adapters/files/folders.ts";
import { openTeam, type OpenTeam } from "../server/adapters/sqlite/team.ts";
import { type Address, formatAddress } from "../server/core/ports/address.ts";
import type { Conversations } from "../server/core/ports/conversations.ts";
import type { Models } from "../server/core/ports/models.ts";
import type { Holder, OldConversations } from "../server/core/ports/old-conversations.ts";
import { type NewTerminal, type Terminal, type TerminalEnd, TerminalsError, type Terminals } from "../server/core/ports/terminals.ts";
import { createSessions, type Sessions } from "../server/core/team/sessions.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";

const nothingOpen = async (): Promise<void> => undefined;

type Ports = Pick<Terminals, "list" | "read" | "screen" | "open" | "close">;

export class FakeTerminals implements Ports {
  records: readonly Terminal[] = [];
  isReachable = true;
  opened: readonly NewTerminal[] = [];
  closed: readonly string[] = [];
  onOpen: (open: () => Address) => Promise<Address> = async (open) => open();
  onList: () => void = () => undefined;
  ignoresClose = false;
  screens = new Map<string, string>();
  failsRead: TerminalsError | null = null;

  private require(): void {
    if (!this.isReachable) throw new TerminalsError("unavailable", false);
  }

  add(changes: Partial<Terminal>): Terminal {
    const terminal: Terminal = {
      session: { address: { machine: null, terminal: `t${this.records.length + 1}` }, createdAtMilliseconds: 1000 + this.records.length },
      isLive: true, end: null, endsWithProgram: true, isProgramRunning: true, processId: 100, name: null, title: "", directory: "/", command: ["/bin/zsh", "-i"], foregroundProgram: "zsh", foregroundDirectory: null,
      labels: {}, hasReportedStatus: false, status: null, statusChangedAtMilliseconds: null, turn: 0, ...changes,
    };
    this.records = [...this.records, terminal];
    return terminal;
  }

  change(address: string, changes: Partial<Terminal>): void {
    this.records = this.records.map((terminal) => (formatAddress(terminal.session.address) === address ? { ...terminal, ...changes } : terminal));
  }

  finish(address: string, end: TerminalEnd): void {
    this.change(address, { isLive: false, end });
  }

  live(): readonly Terminal[] {
    return this.records.filter(({ isLive }) => isLive);
  }

  async list(): Promise<readonly Terminal[]> {
    this.require();
    this.onList();
    return this.records;
  }

  async read(address: Address): Promise<Terminal | null> {
    this.require();
    if (this.failsRead) throw this.failsRead;
    return this.records.find(({ session }) => formatAddress(session.address) === formatAddress(address)) ?? null;
  }

  async screen(address: Address): Promise<string> {
    this.require();
    return this.screens.get(formatAddress(address)) ?? "";
  }

  async open(terminal: NewTerminal): Promise<Address> {
    this.require();
    this.opened = [...this.opened, terminal];
    return this.onOpen(() => {
      if (this.live().some(({ name }) => name === terminal.name)) throw new TerminalsError("name_taken", true);
      return this.add({ name: terminal.name, directory: terminal.directory, labels: terminal.labels, command: terminal.command, foregroundProgram: "claude" }).session.address;
    });
  }

  async close(address: Address): Promise<void> {
    this.require();
    this.closed = [...this.closed, formatAddress(address)];
    if (!this.ignoresClose) this.finish(formatAddress(address), { reason: "killed", exitCode: null });
  }
}

export type World = {
  readonly folder: string;
  readonly path: string;
  readonly terminals: FakeTerminals;
  readonly files: Set<string>;
  readonly unreadable: Set<string>;
  readonly found: { conversation: string | null; arrivedAtMilliseconds: number; last?: string | null | undefined };
  readonly looks: (boolean | undefined)[];
  readonly old: { ids: readonly string[]; holder: Holder | null; failsHolder: boolean; onHolder: () => void; unreadable: number; hasMore: boolean; lists: number };
  readonly clock: { now: number };
  readonly start: () => Promise<Sessions>;
  readonly open: () => Promise<{ readonly team: OpenTeam; readonly sessions: Sessions }>;
  readonly stop: () => Promise<void>;
  readonly rows: (sql: string) => readonly unknown[];
  readonly write: (sql: string) => void;
};

export async function world(context: TestContext, terminals = new FakeTerminals(), command?: string, program: readonly string[] = ["claude"], models: Models | null = null): Promise<World> {
  const folder = temporaryFolder(context);
  ["ant", "bay"].forEach((name) => mkdirSync(join(folder, name, "inside"), { recursive: true }));
  const clock = { now: 1_000_000 };
  const files = new Set<string>();
  const unreadable = new Set<string>();
  const found: World["found"] = { conversation: null, arrivedAtMilliseconds: 0 };
  const looks: (boolean | undefined)[] = [];
  const old: World["old"] = { ids: [], holder: null, failsHolder: false, onHolder: () => undefined, unreadable: 0, hasMore: false, lists: 0 };
  const oldConversations: OldConversations = {
    list: async (place) => {
      if (unreadable.has(place)) throw new Error("SECRET");
      old.lists += 1;
      return { conversations: old.ids.map((id) => ({ id, lastMessage: null })), unreadable: old.unreadable, hasMore: old.hasMore };
    },
    holderOf: async () => {
      const { holder } = old;
      old.onHolder();
      if (old.failsHolder) throw new Error("SECRET");
      return holder;
    },
  };
  const conversations: Conversations = {
    exists: async (place, conversation, looksAgain) => {
      looks.push(looksAgain);
      if (unreadable.has(place)) throw new Error("SECRET");
      return files.has(`${place} ${conversation}`);
    },
    find: async (_place, _mark, _since, last) => {
      found.last = last;
      return found.conversation === null ? null : { conversation: found.conversation, position: "0:0", arrivedAtMilliseconds: found.arrivedAtMilliseconds };
    },
    read: () => assert.fail("nothing is read"),
    readPage: () => assert.fail("nothing is read"),
    positionOf: () => assert.fail("nothing is read"),
  };
  const ids = Array.from({ length: 20 }, (_item, index) => `conversation-${index + 1}`).values();
  let close: () => Promise<void> = nothingOpen;
  const open = async () => {
    await close();
    const team = await openTeam({ rules: deliveryRules, folder: join(folder, "team"), now: () => clock.now });
    close = team.close;
    if (!team.store.projects().length) {
      team.store.createProject({ name: "one", cardPrefix: "ONE" });
      ["ant", "bay"].forEach((name) => assert.equal(team.store.createBot({ project: 1, name, agent: "claude", folder: join(folder, name), description: "", reusesFolder: false }, clock.now).kind, "created"));
    }
    const claude = createClaude(program);
    const sessions = createSessions({ team: team.id, oldTeams: team.oldTeams, store: team.store, sessions: team.sessions, models: team.models, terminals, folders: createFolders(), ...(command !== undefined && { command }), agents: [claude, createDroid(["droid"])], programs: new Map([["claude", { agent: claude, conversations, oldConversations, ...(models && { models }) }]]), now: () => clock.now, newConversation: () => ids.next().value ?? assert.fail() });
    return { team, sessions };
  };
  const stop = async () => {
    await close();
    close = nothingOpen;
  };
  context.after(() => close());
  const path = join(folder, "team", "team.db");
  return { folder, path, terminals, files, unreadable, found, looks, old, clock, open, stop, start: async () => (await open()).sessions, rows: (sql) => rowsIn(path, sql), write: (sql) => writeIn(path, sql) };
}
