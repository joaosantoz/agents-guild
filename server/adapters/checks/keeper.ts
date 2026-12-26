import { spawn } from "node:child_process";
import { constants } from "node:os";
import type { CheckEnd, CheckProcess } from "../../core/ports/checks.ts";
import { createEnding, oursIn } from "./ending.ts";
import { linesOf } from "./lines.ts";
import { lowerPriorityTo } from "./priority.ts";
import { type Program, readPrograms } from "./table.ts";

export type KeeperRequest = { readonly command: string; readonly folder: string; readonly limitMilliseconds: number; readonly graceMilliseconds: number };

export type KeeperMessage = { readonly kind: "ready"; readonly process: CheckProcess } | { readonly kind: "ended"; readonly end: CheckEnd; readonly output: string; readonly left: number | null };

const gate = `read -r word && [ "$word" = go ] || exit 125
exec </dev/null 2>&1
exec /bin/sh -c "$1"`;
const mostOutput = 16 * 1024;
const priority = 10;
const longestOutputWait = 500;

const cut: CheckEnd = { kind: "cut" };

const wait = (milliseconds: number) => new Promise<void>((resolve) => void setTimeout(resolve, milliseconds));
const tell = (message: KeeperMessage) => new Promise<void>((resolve) => void process.stdout.write(`${JSON.stringify(message)}\n`, () => resolve()));

function programsNow(): readonly Program[] {
  try {
    return readPrograms();
  } catch {
    return [];
  }
}

function endOf(code: number | null, signal: NodeJS.Signals | null): CheckEnd {
  if (code === 0) return { kind: "passed" };
  if (code === null) return { kind: "signal", signal: signal === null ? 0 : constants.signals[signal] };
  return code === 127 ? { kind: "notFound" } : { kind: "failed", exitCode: code };
}

async function keep(words: AsyncIterator<string>, server: number): Promise<void> {
  const first = await words.next();
  if (first.done) return;
  const { command, folder, limitMilliseconds, graceMilliseconds } = JSON.parse(first.value) as KeeperRequest;
  const ours = oursIn(programsNow(), [process.pid, server]);
  if (!ours.length) return tell({ kind: "ended", end: { kind: "notStarted" }, output: "", left: 0 });

  const child = spawn("/bin/sh", ["-c", gate, "sh", ` ${command}`], { cwd: folder, detached: true, stdio: ["pipe", "pipe", "ignore"] });
  const exited = new Promise<CheckEnd>((resolve) => void child.once("error", () => resolve({ kind: "notStarted" })).once("exit", (code, signal) => resolve(endOf(code, signal))));
  const closed = new Promise<void>((resolve) => void child.once("close", () => resolve()));
  let output = Buffer.alloc(0);
  child.stdout.on("data", (part: Buffer) => void (output = Buffer.from(Buffer.concat([output, part]).subarray(-mostOutput))));
  child.stdin.on("error", () => undefined);

  const leader = programsNow().find(({ number }) => number === child.pid);
  if (!leader) {
    child.stdin.end();
    return tell({ kind: "ended", end: { kind: "notStarted" }, output: "", left: 0 });
  }
  const endAll = createEnding(leader, ours, () => child.exitCode === null && child.signalCode === null);
  await tell({ kind: "ready", process: { number: leader.number, startedAt: leader.startedAt } });

  const answer = await words.next();
  if (answer.done || answer.value !== "go") {
    child.stdin.end();
    await endAll(graceMilliseconds);
    return tell({ kind: "ended", end: cut, output: "", left: 0 });
  }
  child.stdin.end("go\n");
  const limit = new Promise<CheckEnd>((resolve) => void setTimeout(() => resolve({ kind: "timeLimit" }), limitMilliseconds));
  const end = await Promise.race([exited, limit, words.next().then(() => cut)]);
  const left = await endAll(graceMilliseconds);
  await Promise.race([closed, wait(longestOutputWait)]);
  return tell({ kind: "ended", end, output: output.toString("utf8"), left });
}

const words = linesOf(process.stdin);
process.stdout.on("error", () => undefined);
lowerPriorityTo(priority);
await keep(words, process.ppid);
process.exit();
