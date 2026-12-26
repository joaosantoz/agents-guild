import { type ChildProcess, spawn } from "node:child_process";
import { type Fields, fieldsOf, parsed, textOf } from "../../lines/fields.ts";

// Droid ends by itself, in less than 0.1 s, when its input closes.
const longestEnd = 2000;

export type Reply = { readonly kind: "result"; readonly result: Fields } | { readonly kind: "refused"; readonly words: string | null };
export type Request = (method: string, parameters: Fields) => Promise<Reply>;

export type ProtocolPlace = { readonly program: string; readonly folder: string; readonly environment: NodeJS.ProcessEnv; readonly timeLimit: number };

function linesOf(onLine: (line: string) => void): (part: string) => void {
  let rest = "";
  return (part) => {
    const lines = (rest + part).split("\n");
    rest = lines.pop() ?? "";
    lines.forEach(onLine);
  };
}

async function endOf(child: ChildProcess, ended: Promise<void>): Promise<void> {
  child.stdin?.end();
  const timer = setTimeout(() => child.kill("SIGKILL"), longestEnd);
  await ended;
  clearTimeout(timer);
  child.stdout?.destroy();
}

// Runs `droid acp`, the Agent Client Protocol of Droid, and returns only after its process ended. Null when it ended before, or took longer than the limit.
// https://agentclientprotocol.com/protocol/session-config-options
export async function withProtocol<Value>({ program, folder, environment, timeLimit }: ProtocolPlace, use: (request: Request) => Promise<Value>): Promise<Value | null> {
  // Without a free descriptor, Node gives a child without its streams.
  const child: ChildProcess = spawn(program, ["acp"], { cwd: folder, env: environment, stdio: ["pipe", "pipe", "ignore"] });
  const ended = new Promise<void>((resolve) => {
    child.once("exit", () => resolve());
    child.once("error", () => resolve());
  });
  const waiting = new Map<number, (reply: Reply) => void>();
  child.stdin?.on("error", () => undefined);
  child.stdout?.setEncoding("utf8").on("data", linesOf((line) => {
    const { id, method, result, error } = parsed(line);
    if (typeof id !== "number" || method !== undefined) return;
    waiting.get(id)?.(error === undefined ? { kind: "result", result: fieldsOf(result) } : { kind: "refused", words: textOf(fieldsOf(error).message) });
    waiting.delete(id);
  }));
  let last = 0;
  const request: Request = (method, params) =>
    new Promise((resolve) => {
      last += 1;
      waiting.set(last, resolve);
      child.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", id: last, method, params })}\n`);
    });
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeLimit);
  });
  try {
    return await Promise.race([request("initialize", { protocolVersion: 1, clientCapabilities: {} }).then(() => use(request)), late, ended.then(() => null)]);
  } finally {
    clearTimeout(timer);
    await endOf(child, ended);
  }
}
