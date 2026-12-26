import type { ChooseLeadAsBot } from "../server/core/ports/leads.ts";
import { knownLooks } from "../server/http/team.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { createPeers } from "../server/adapters/ps/peers.ts";
import { openTeam, type OpenTeam } from "../server/adapters/sqlite/team.ts";
import { type Address, formatAddress } from "../server/core/ports/address.ts";
import type { Terminal, Terminals } from "../server/core/ports/terminals.ts";
import type { ChangeCategoriesAsBot, ChooseLookAsBot, DescribeAsBot } from "../server/core/ports/team-changes.ts";
import type { CheckWorktrees } from "../server/core/team/check-worktrees.ts";
import { createBotStarts } from "../server/core/team/bot-starts.ts";
import { type Caller, type CallersOptions, createCallers } from "../server/core/team/callers.ts";
import { createTeamCommand } from "../server/core/team/command.ts";
import { createResults } from "../server/core/team/run-results.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import type { UsageCommand } from "../server/core/team/usage-command.ts";
import { type CommandSocket, openCommandSocket } from "../server/http/command.ts";
import { commandFileOf, inShell } from "../server/core/team/command-file.ts";
import { temporaryFolder } from "./team-folders.ts";

export type Program = Pick<Terminal, "isLive" | "processId"> & { readonly created: number };
export type Result = { readonly code: number | null; readonly output: string; readonly errors: string };
export type Team = OpenTeam & { readonly folder: string; readonly path: string; readonly programs: Map<string, Program>; readonly log: string[]; readonly socket: CommandSocket };

export const receiptOfTests = "0".repeat(32);
export const startsOf = (board: OpenTeam["board"], now = () => 5) => createBotStarts(board, now, () => null, "/t/bin/guild");
export const noWorktrees: Pick<CheckWorktrees, "find"> = { find: async () => ({ kind: "notAWorktree" }) };

export const noUsage: UsageCommand = async () => null;

export const resultsOf = (store: OpenTeam["board"]) => createResults({ store, team: "/t/bin/guild", hasReceipts: () => true, newReceipt: () => receiptOfTests, now: () => 5 });

// The process of the test calls, as the program of a terminal.
export const calling = (places: CallersOptions, line: readonly number[] = [process.pid]): Promise<Caller | null> => createCallers(places)(line);

export const nobody = { peers: createPeers(), callerOf: async () => null };

// Sends each body as it is, all of them on one connection, after a line arrives in its input.
export const sender = `const { Agent, request } = require("node:http");
const [socketPath, path, ...bodies] = process.argv.slice(1);
const agent = new Agent({ keepAlive: true, maxSockets: 1 });
const send = (body) => new Promise((resolve) => request({ socketPath, path, method: "POST", agent }, async (response) => resolve(response.statusCode + " " + Buffer.concat(await response.toArray()))).end(body));
(async () => { for (const body of bodies) { if (body === "wait") { process.stdout.write("waits\\n"); await new Promise((resolve) => process.stdin.once("data", resolve)); } else console.log(await send(body)); } process.exit(); })();`;

export const commandOf = (folder: string): string => inShell(commandFileOf(folder));

export const client = fileURLToPath(new URL("../server/command/team.ts", import.meta.url));

export const terminalWith = (address: Address, { created, isLive, processId }: Program) => ({ session: { address, createdAtMilliseconds: created }, isLive, processId }) as Terminal;

export const addBots = (store: OpenTeam["store"], place: string) => {
  store.createProject({ name: "one", cardPrefix: "ONE" });
  store.createProject({ name: "two", cardPrefix: "TWO" });
  [["ant", 1], ["bay", 1], ["cod", 1], ["elm", 2]].forEach(([name, project]) => {
    mkdirSync(`${place}/${name}`);
    assert.equal(store.createBot({ project: Number(project), name: String(name), agent: "droid", folder: `${place}/${name}`, description: `is ${name}`, reusesFolder: false }, 1).kind, "created");
  });
};

export const sessions = "insert into session (bot, opened_ms, address, terminal_created_ms) values (1, 1, 't1', 10), (2, 1, 't2', 20), (4, 1, 't4', 40)";

export async function teamIn(context: TestContext, place = temporaryFolder(context), terminals?: Pick<Terminals, "read">, rules = deliveryRules, usageOf: (team: OpenTeam) => UsageCommand = () => noUsage, isOrganized = false): Promise<Team> {
  const folder = join(place, "team");
  const team = await openTeam({ rules, folder, now: () => 1 });
  const path = join(folder, "team.db");
  const programs = new Map<string, Program>();
  const log: string[] = [];
  const read: Terminals["read"] = async (address) => {
    const program = programs.get(formatAddress(address));
    return program ? terminalWith(address, program) : null;
  };
  const live = { startAsBot: () => assert.fail(), stopAsBot: () => assert.fail(), bots: () => [], describeAsBot: (asked: DescribeAsBot) => team.store.describeAsBot(asked, 5), chooseLeadAsBot: (asked: ChooseLeadAsBot) => team.store.chooseLeadAsBot(asked, 5), chooseLookAsBot: (asked: ChooseLookAsBot) => team.store.chooseLookAsBot(asked, 5), changeCategoriesAsBot: (asked: ChangeCategoriesAsBot) => team.store.changeCategoriesAsBot(asked, 5) };
  const command = createTeamCommand({ ...(isOrganized && { live }), team: commandOf(folder), store: team.store, board: team.board, notes: team.notes, results: resultsOf(team.board), starts: startsOf(team.board), worktrees: noWorktrees, looks: knownLooks, usage: usageOf(team), rooms: team.rooms, now: () => 5 });
  const socket = await openCommandSocket({ folder, client, peers: createPeers(), callerOf: createCallers({ sessions: team.sessions, terminals: terminals ?? { read } }), command, log: (line) => void log.push(line) });
  context.after(async () => {
    await socket.close().catch(() => undefined);
    await team.close().catch(() => undefined);
  });
  addBots(team.store, place);
  return { ...team, folder, path, programs, log, socket };
}

export function start(folder: string, words: readonly string[], input: string | Buffer = ""): { readonly pid: number; readonly result: Promise<Result> } {
  const shell = spawn("/bin/sh", ["-c", '"$0" "$@"; exit $?', commandFileOf(folder), ...words], { env: { PATH: "/usr/bin:/bin" } });
  shell.stdin.on("error", () => undefined);
  shell.stdin.end(input);
  const result = Promise.all([text(shell.stdout), text(shell.stderr), once(shell, "exit")]).then(([output, errors, [code]]) => ({ code: code as number | null, output, errors }));
  return { pid: shell.pid ?? 0, result };
}

export async function runAs({ folder, programs }: Team, address: string, words: readonly string[], input?: string | Buffer): Promise<Result> {
  const { pid, result } = start(folder, words, input);
  programs.set(address, { created: Number(address.slice(1)) * 10, isLive: true, processId: pid });
  return result;
}
