import { spawn } from "node:child_process";
import { formatAddress, parseAddress, type Address } from "../../core/ports/address.ts";
import type { Following, NewTerminal, Terminal, TerminalChange, Terminals } from "../../core/ports/terminals.ts";
import { attachTerminal } from "./attach.ts";
import { HcError, type HcOptions, jsonOf, runHc } from "./command.ts";
import { createEventReader } from "./events.ts";
import { fieldsOf, textOf } from "./fields.ts";
import { machinesOf, terminalOf } from "./records.ts";

const readTimeout = 10_000;
const openTimeout = 30_000;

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

function openOptions({ machine, name, directory, labels, command }: NewTerminal): readonly string[] {
  const place = machine === null ? [] : [`--on=${machine}`];
  const marks = Object.entries(labels).map(([label, value]) => `--label=${label}=${value}`);
  return ["run", "--bg", "--json", "--no-parent", ...place, `--cwd=${directory}`, `--name=${name}`, ...marks, "--", ...command];
}

async function readTerminal(options: HcOptions, address: Address): Promise<Terminal | null> {
  const answer = await runHc(options, ["get", "--json", formatAddress(address)], readTimeout).catch((error: unknown) => {
    if (error instanceof HcError && error.kind === "not_found") return null;
    throw error;
  });
  if (answer === null) return null;
  const terminal = terminalOf(answer);
  if (terminal === null) throw new HcError("unknown");
  return terminal;
}

export function createTerminals(options: HcOptions): Pick<Terminals, "follow" | "read" | "machines" | "open" | "attach"> {
  return {
    follow: (onChange) => follow(options, onChange),
    read: (address) => readTerminal(options, address),
    attach: (address, attachment) => attachTerminal(options, async () => (await readTerminal(options, address))?.isLive ?? false, address, attachment),
    machines: async () => {
      const answer = await runHc(options, ["machine", "ls", "--json"], readTimeout);
      if (!Array.isArray(fieldsOf(answer).machines)) throw new HcError("unknown");
      return machinesOf(answer);
    },
    open: async (terminal) => {
      if (terminal.command.length < 2) throw new HcError("invalid_params");
      const answer = await runHc(options, openOptions(terminal), openTimeout);
      const address = parseAddress(textOf(fieldsOf(answer).address) ?? "");
      if (address === null) throw new HcError("unknown");
      return address;
    },
  };
}
