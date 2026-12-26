import { once } from "node:events";
import { chmodSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, request as ask, type ServerResponse } from "node:http";
import type { Socket } from "node:net";
import { dirname, join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { type CommandAction, type CommandAnswer, commandPath, type CommandRequest } from "../../contract/command.ts";
import { boardActionOf } from "./board-command.ts";
import { answeredActionOf, resultActionOf } from "./result-command.ts";
import { startActionOf } from "./start-command.ts";
import { startBotActionOf, stopActionOf } from "./stop-command.ts";
import { modelActionOf } from "./model-command.ts";
import { teamActionOf } from "./team-command.ts";
import { noteActionOf } from "./note-command.ts";
import { reminderActionOf } from "./reminders.ts";
import { roomActionOf } from "./room-command.ts";
import { usageActionOf } from "./usage-command.ts";
import type { Permissions } from "../core/team/permissions.ts";
import { longestHookRequest, type PermissionHookAnswer, type PermissionHookRequest, permissionPath } from "../../contract/permission.ts";
import type { Caller } from "../core/team/callers.ts";
import type { TeamCommand } from "../core/team/command.ts";
import { commandFileOf, inShell, oldCommandFileOf } from "../core/team/command-file.ts";

export class CommandSocketError extends Error {}

export type CommandSocketOptions = {
  readonly folder: string;
  readonly client: string;
  readonly peers: { readonly lineOf: (connection: Socket) => Promise<readonly number[]> };
  readonly callerOf: (line: readonly number[]) => Promise<Caller | null>;
  readonly command: TeamCommand;
  readonly permissions?: Pick<Permissions, "ask"> | null;
  readonly log: (text: string) => void;
  // The server didn't find itself on the other side of its own socket, which closed.
  readonly onClosed?: () => void;
  readonly betweenChecksMilliseconds?: number;
};

export type CommandSocket = {
  readonly close: () => Promise<void>;
};

const longestPath = 103;
const longestRequest = longestHookRequest;
const mostConnections = 200;
const mostChecks = 3;
const betweenChecks = 5000;
const oldClient = { kind: "refused", reason: "This guild is older than the server of the team. Nothing was saved. Run the same line again." } as const;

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
  if (kind === "listOfUser") return typeof fields["room"] === "string" || fields["room"] === null ? { kind, room: fields["room"] } : null;
  if (kind === "cancel") return isId(message) ? { kind, message } : null;
  if (kind !== "message") return boardActionOf(fields) ?? answeredActionOf(fields) ?? resultActionOf(fields) ?? startActionOf(fields) ?? startBotActionOf(fields) ?? stopActionOf(fields) ?? modelActionOf(fields) ?? teamActionOf(fields) ?? noteActionOf(fields) ?? reminderActionOf(fields) ?? roomActionOf(fields) ?? usageActionOf(value);
  const isMessage = typeof text === "string" && Array.isArray(to) && to.length > 0 && to.every((name) => typeof name === "string");
  return isMessage ? { kind, to, text } : null;
}

// The caller used to say its own number. Now only the system says it.
const bringsNumber = (text: string): boolean => "process" in fieldsOf(JSON.parse(text));

function requestOf(text: string): CommandRequest | null {
  const action = actionOf(fieldsOf(JSON.parse(text)).action);
  return action && { action };
}

function hookRequestOf(text: string): PermissionHookRequest | null {
  const { input } = fieldsOf(JSON.parse(text));
  return typeof input === "string" || input === null ? { input } : null;
}

function write(response: ServerResponse, status: number, answer?: CommandAnswer | PermissionHookAnswer): void {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(answer && JSON.stringify(answer));
}

export async function openCommandSocket({ folder, client, peers, callerOf, command, permissions = null, log, onClosed, betweenChecksMilliseconds = betweenChecks }: CommandSocketOptions): Promise<CommandSocket> {
  const path = socketPathOf(folder);
  removeOldSocket(path);
  writeCommandFile(folder, client);

  // Decided when the connection arrives, so its number can't pass to another process before the request.
  const connections = new Map<Socket, { readonly line: Promise<readonly number[]>; readonly caller: Promise<Caller | null> }>();
  const callerOn = (socket: Socket) => connections.get(socket)?.caller ?? Promise.resolve(null);
  const ownPath = `/${randomUUID()}`;

  async function isOurs(socket: Socket): Promise<boolean> {
    const [first] = (await connections.get(socket)?.line.catch(() => [])) ?? [];
    return first === process.pid;
  }

  // The answer goes only to this connection. Nothing on this socket lists, reads or answers a request.
  async function askPermission(asked: PermissionHookRequest, caller: Promise<Caller | null>, response: ServerResponse): Promise<void> {
    if (!permissions) return write(response, 200, { decision: null });
    const hangUp = permissions.ask(caller, asked.input, (reply) => write(response, 200, typeof reply === "object" && reply !== null ? reply : { decision: reply }));
    response.once("close", hangUp);
    log("guild permission");
  }

  async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.url === ownPath) return write(response, (await isOurs(request.socket)) ? 204 : 500);
    if (request.method === "POST" && request.url === permissionPath) {
      const body = await bodyOf(request);
      if (body !== null && bringsNumber(body)) return write(response, 400, oldClient);
      const asked = body === null ? null : hookRequestOf(body);
      return asked ? askPermission(asked, callerOn(request.socket), response) : write(response, 400);
    }
    if (request.method !== "POST" || request.url !== commandPath) return write(response, 404);
    const body = await bodyOf(request);
    if (body === null) return write(response, 200, { kind: "refused", reason: "The text is too long. Write the content in a file and send its path." });
    if (bringsNumber(body)) return write(response, 400, oldClient);
    const asked = requestOf(body);
    if (!asked) return write(response, 400);
    const given = await command(callerOn(request.socket), asked.action);
    log(`guild ${asked.action.kind}: ${given.kind}`);
    return write(response, 200, given);
  }

  const server = createServer((request, response) => {
    answer(request, response).catch(() => {
      log("guild: failed");
      response.destroy();
    });
  });
  server.maxConnections = mostConnections;
  server.on("connection", (socket) => {
    const line = peers.lineOf(socket);
    const caller = line.then(callerOf);
    caller.catch(() => undefined);
    connections.set(socket, { line, caller });
    socket.once("close", () => connections.delete(socket));
  });
  server.listen(path);
  await once(server, "listening");
  chmodSync(path, 0o600);

  let closing: Promise<unknown> | null = null;
  const close = async () => {
    closing ??= once(server.close(), "close");
    connections.forEach((_who, socket) => socket.destroy());
    await closing;
  };

  const findsItself = () =>
    new Promise<boolean>((resolve) => {
      ask({ socketPath: path, path: ownPath, method: "POST", agent: false }, (response) => resolve(response.resume().statusCode === 204))
        .on("error", () => resolve(false))
        .end();
    });

  async function check(): Promise<void> {
    // A computer that is busy for a moment isn't a reason to close.
    for (let tries = 0; tries < mostChecks; tries += 1) {
      if (tries > 0) await pause(betweenChecksMilliseconds, undefined, { ref: false });
      if (closing || (await findsItself())) return;
    }
    if (closing) return;
    await close();
    log("guild: closed, because the system didn't say who opened a connection");
    onClosed?.();
  }

  void check();
  return { close };
}
