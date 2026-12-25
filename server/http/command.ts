import { once } from "node:events";
import { chmodSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Socket } from "node:net";
import { dirname, join } from "node:path";
import { type CommandAction, type CommandAnswer, commandPath, type CommandRequest } from "../../contract/command.ts";
import { boardActionOf } from "./board-command.ts";
import { resultActionOf } from "./result-command.ts";
import { startActionOf } from "./start-command.ts";
import { startBotActionOf, stopActionOf } from "./stop-command.ts";
import { noteActionOf } from "./note-command.ts";
import { roomActionOf } from "./room-command.ts";
import { usageActionOf } from "./usage-command.ts";
import type { Permissions } from "../core/team/permissions.ts";
import { longestHookRequest, type PermissionHookAnswer, type PermissionHookRequest, permissionPath } from "../../contract/permission.ts";
import type { TeamCommand } from "../core/team/command.ts";
import { commandFileOf, inShell, oldCommandFileOf } from "../core/team/command-file.ts";

export class CommandSocketError extends Error {}

export type CommandSocketOptions = {
  readonly folder: string;
  readonly client: string;
  readonly command: TeamCommand;
  readonly permissions?: Pick<Permissions, "ask"> | null;
  readonly log: (text: string) => void;
};

export type CommandSocket = {
  readonly close: () => Promise<void>;
};

const longestPath = 103;
const longestRequest = longestHookRequest;

export function socketPathOf(folder: string): string {
  const path = join(folder, "team.sock");
  const extra = Buffer.byteLength(path) - longestPath;
  if (extra > 0) throw new CommandSocketError(`${folder} is ${extra} bytes too long for the socket of the team. Choose a shorter one`);
  return path;
}

const commandStart = "#!/bin/sh\nexec ";

const notCreatedHere = (path: string) => new CommandSocketError(`${path} isn't what the server created. Move it away, and start again`);

// The command had this name before. Only a permission goes on, because a terminal that was open during the update still asks with the old line.
// The start is the same as before, so a server of the previous version also knows this file as its own.
const oldNameScript = `[ "$#" = 2 ] && [ "$2" = permission ] && exec "$0" permission; printf "%s\\n" "$1" >&2; exit 1`;
const oldNameStart = `${commandStart}/bin/sh -c ${inShell(oldNameScript)} `;
const oldCommand = /^#!\/bin\/sh\nexec '[^\n]*\/command\/team\.ts' '[^\n]*\/team\.sock' [^\n]*"\$@"\n$/;

function replaceFile(path: string, content: string): void {
  const unfinished = `${path}.new`;
  rmSync(unfinished, { force: true });
  writeFileSync(unfinished, content, { flag: "wx", mode: 0o700 });
  renameSync(unfinished, path);
}

// The user can have a file of their own there, also one that the server can't read.
function isOldCommand(path: string): boolean {
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) return false;
  try {
    const present = readFileSync(path, "utf8");
    return oldCommand.test(present) || present.startsWith(oldNameStart);
  } catch {
    return false;
  }
}

function replaceOldCommand(folder: string): void {
  const path = oldCommandFileOf(folder);
  if (!isOldCommand(path)) return;
  const command = commandFileOf(folder);
  const moved = `The command team is now guild. This one did nothing. Run the same line with: ${inShell(command)}`;
  replaceFile(path, `${oldNameStart}${[command, moved].map(inShell).join(" ")} "$@"\n`);
}

function writeCommandFile(folder: string, client: string): void {
  const path = commandFileOf(folder);
  const place = dirname(path);
  if (!lstatSync(place, { throwIfNoEntry: false })) mkdirSync(place, { mode: 0o700 });
  if (!lstatSync(place).isDirectory()) throw notCreatedHere(place);
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (entry && !(entry.isFile() && readFileSync(path, "utf8").startsWith(commandStart))) throw notCreatedHere(path);
  replaceFile(path, `${commandStart}${[process.execPath, client, socketPathOf(folder), inShell(path)].map(inShell).join(" ")} "$@"\n`);
  replaceOldCommand(folder);
}

function removeOldSocket(path: string): void {
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (entry && !entry.isSocket()) throw new CommandSocketError(`${path} isn't a socket. Move it away, and start again`);
  if (entry) rmSync(path);
}

async function bodyOf(request: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length <= longestRequest) chunks.push(chunk);
  }
  return length <= longestRequest ? Buffer.concat(chunks).toString("utf8") : null;
}

const fieldsOf = (value: unknown): Readonly<Record<string, unknown>> => (typeof value === "object" && value !== null ? { ...value } : {});

const isId = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;

function actionOf(value: unknown): CommandAction | null {
  const fields = fieldsOf(value);
  const { kind, to, text, message } = fields;
  if (kind === "bots" || kind === "list") return { kind };
  if (kind === "cancel") return isId(message) ? { kind, message } : null;
  if (kind !== "message") return boardActionOf(fields) ?? resultActionOf(fields) ?? startActionOf(fields) ?? startBotActionOf(fields) ?? stopActionOf(fields) ?? noteActionOf(fields) ?? roomActionOf(fields) ?? usageActionOf(value);
  const isMessage = typeof text === "string" && Array.isArray(to) && to.length > 0 && to.every((name) => typeof name === "string");
  return isMessage ? { kind, to, text } : null;
}

function requestOf(text: string): CommandRequest | null {
  const { process, action: value } = fieldsOf(JSON.parse(text));
  const action = actionOf(value);
  return isId(process) && action ? { process, action } : null;
}

function hookRequestOf(text: string): PermissionHookRequest | null {
  const { process, input } = fieldsOf(JSON.parse(text));
  return isId(process) && (typeof input === "string" || input === null) ? { process, input } : null;
}

function write(response: ServerResponse, status: number, answer?: CommandAnswer | PermissionHookAnswer): void {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(answer && JSON.stringify(answer));
}

export async function openCommandSocket({ folder, client, command, permissions = null, log }: CommandSocketOptions): Promise<CommandSocket> {
  const path = socketPathOf(folder);
  removeOldSocket(path);
  writeCommandFile(folder, client);

  // The answer goes only to this connection. Nothing on this socket lists, reads or answers a request.
  async function askPermission(asked: PermissionHookRequest, response: ServerResponse): Promise<void> {
    if (!permissions) return write(response, 200, { decision: null });
    const hangUp = permissions.ask(asked.process, asked.input, (decision) => write(response, 200, { decision }));
    response.once("close", hangUp);
    log("guild permission");
  }

  async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.method === "POST" && request.url === permissionPath) {
      const body = await bodyOf(request);
      const asked = body === null ? null : hookRequestOf(body);
      return asked ? askPermission(asked, response) : write(response, 400);
    }
    if (request.method !== "POST" || request.url !== commandPath) return write(response, 404);
    const body = await bodyOf(request);
    if (body === null) return write(response, 200, { kind: "refused", reason: "The text is too long. Write the content in a file and send its path." });
    const asked = requestOf(body);
    if (!asked) return write(response, 400);
    const given = await command(asked.process, asked.action);
    log(`guild ${asked.action.kind}: ${given.kind}`);
    return write(response, 200, given);
  }

  const server = createServer((request, response) => {
    answer(request, response).catch(() => {
      log("guild: failed");
      response.destroy();
    });
  });
  const connections = new Set<Socket>();
  server.on("connection", (socket) => {
    connections.add(socket);
    socket.once("close", () => connections.delete(socket));
  });
  server.listen(path);
  await once(server, "listening");
  chmodSync(path, 0o600);

  return {
    close: async () => {
      const closed = once(server, "close");
      server.close();
      connections.forEach((socket) => socket.destroy());
      await closed;
    },
  };
}
