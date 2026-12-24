import { spawn } from "node:child_process";
import { formatAddress, parseAddress, type Address } from "../../core/ports/address.ts";
import type { CommandResult, Following, NewTerminal, RemoteCommand, Terminal, TerminalChange, Terminals } from "../../core/ports/terminals.ts";
import { attachTerminal } from "./attach.ts";
import { HcError, type HcOptions, jsonOf, runHc } from "./command.ts";
import { createEventReader } from "./events.ts";
import { fieldsOf, numberOf, textOf } from "./fields.ts";
import { machinesOf, terminalOf } from "./records.ts";

const readTimeout = 10_000;
const openTimeout = 30_000;
const closeTimeout = 15_000;
const answerDelay = 15_000;

function follow({ command, environment }: HcOptions, onChange: (change: TerminalChange) => void): Following {
  const child = spawn(command, ["events", "--json"], { env: environment, stdio: ["ignore", "pipe", "ignore"] });
  const read = createEventReader();
  let isStopped = false;
  let pending = "";
  child.stdout.setEncoding("utf8").on("data", (text: string) => {
    const lines = (pending + text).split("\n");
    pending = lines.pop() ?? "";
    lines.forEach((line) => {
      const change = isStopped ? null : read(jsonOf(line));
      if (change) onChange(change);
    });
  });
  const ended = new Promise<void>((resolve) => {
    child.once("error", () => resolve());
    child.once("close", () => resolve());
  });
  const stop = () => {
    isStopped = true;
    child.kill();
  };
  return { ended, stop };
}

async function list(options: HcOptions, signal: AbortSignal): Promise<readonly Terminal[]> {
  if (signal.aborted) throw new HcError("unavailable");
  const answer = Promise.withResolvers<readonly Terminal[]>();
  const following = follow(options, (change) => change.kind === "everything" && answer.resolve(change.terminals));
  void following.ended.then(() => answer.reject(new HcError("unavailable")));
  const timer = setTimeout(() => answer.reject(new HcError("timeout")), readTimeout);
  signal.addEventListener("abort", following.stop);
  try {
    return await answer.promise;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", following.stop);
    following.stop();
  }
}

function openOptions({ machine, name, directory, labels, command }: NewTerminal): readonly string[] {
  const place = machine === null ? [] : [`--on=${machine}`];
  const marks = Object.entries(labels).map(([label, value]) => `--label=${label}=${value}`);
  return ["run", "--bg", "--json", "--no-parent", ...place, `--cwd=${directory}`, `--name=${name}`, ...marks, "--", ...command];
}

const decoded = (value: unknown) => Buffer.from(textOf(value) ?? "", "base64").toString("utf8");

async function run(options: HcOptions, { machine, directory, command, timeoutSeconds }: RemoteCommand): Promise<CommandResult> {
  const place = machine === null ? [] : [`--on=${machine}`];
  const answer = fieldsOf(await runHc(options, ["exec", "--json", ...place, `--cwd=${directory}`, `--timeout=${timeoutSeconds}`, "--", ...command], timeoutSeconds * 1000 + answerDelay));
  const exitCode = numberOf(answer.code);
  if (answer.timed_out === true) throw new HcError("timeout");
  if (exitCode === null) throw new HcError("unknown");
  return { exitCode, output: decoded(answer.stdout), errorOutput: decoded(answer.stderr) };
}

async function readTerminal(options: HcOptions, address: Address, signal: AbortSignal): Promise<Terminal | null> {
  const answer = await runHc(options, ["get", "--json", formatAddress(address)], readTimeout, signal).catch((error: unknown) => {
    if (error instanceof HcError && error.kind === "not_found") return "notFound";
    throw error;
  });
  if (answer === "notFound") return null;
  const terminal = terminalOf(answer);
  if (terminal === null) throw new HcError("unknown");
  return terminal;
}

export function createTerminals(options: HcOptions): Pick<Terminals, "follow" | "read" | "list" | "machines" | "open" | "close" | "run" | "stopReading" | "attach"> {
  const reading = new AbortController();
  return {
    follow: (onChange) => follow(options, onChange),
    read: (address) => readTerminal(options, address, reading.signal),
    attach: (address, attachment) => attachTerminal(options, async () => (await readTerminal(options, address, reading.signal))?.isLive ?? false, address, attachment),
    list: () => list(options, reading.signal),
    machines: async () => {
      const answer = await runHc(options, ["machine", "ls", "--json"], readTimeout, reading.signal);
      if (!Array.isArray(fieldsOf(answer).machines)) throw new HcError("unknown");
      return machinesOf(answer);
    },
    close: async (address) => {
      await runHc(options, ["kill", "--json", formatAddress(address)], closeTimeout);
    },
    run: (command) => run(options, command),
    stopReading: () => reading.abort(),
    open: async (terminal) => {
      if (terminal.command.length < 2) throw new HcError("invalid_params");
      const answer = await runHc(options, openOptions(terminal), openTimeout);
      const address = parseAddress(textOf(fieldsOf(answer).address) ?? "");
      if (address === null) throw new HcError("unknown");
      return address;
    },
  };
}
