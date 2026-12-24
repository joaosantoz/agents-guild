import { spawn } from "node-pty";
import { formatAddress, type Address } from "../../core/ports/address.ts";
import type { AttachOptions, Attachment } from "../../core/ports/terminals.ts";
import type { HcOptions } from "./command.ts";

const refusedExitCodes = [3, 11];

export function attachCommand(platform: NodeJS.Platform, command: string, address: Address, historyLines: number): readonly [string, readonly string[]] {
  const options = ["attach", `--history=${historyLines}`, "--", formatAddress(address)];
  return platform === "linux" ? ["setpriv", ["--pdeathsig", "HUP", "--", command, ...options]] : [command, options];
}

export function attachTerminal({ command, environment }: HcOptions, isLive: () => Promise<boolean>, address: Address, { size, historyLines, onOutput }: AttachOptions): Attachment {
  const [program, options] = attachCommand(process.platform, command, address, historyLines);
  const terminal = spawn(program, [...options], {
    name: "xterm-256color",
    cols: size.columns,
    rows: size.rows,
    env: environment,
    encoding: null,
  });
  let isOver = false;
  let isClosed = false;
  terminal.onData((data) => {
    if (!isClosed) onOutput(Buffer.from(data));
  });
  const reasonFor = async (exitCode: number) => {
    if (isClosed) return "detached";
    if (refusedExitCodes.includes(exitCode) || !(await isLive().catch(() => true))) return "finished";
    return exitCode === 0 ? "detached" : "lost";
  };
  const ended = new Promise<number>((resolve) => terminal.onExit(({ exitCode }) => resolve(exitCode))).then((exitCode) => {
    isOver = true;
    return reasonFor(exitCode);
  });
  const whileRunning = (act: () => void) => {
    if (!isOver && !isClosed) act();
  };
  return {
    write: (text) => whileRunning(() => terminal.write(text)),
    resize: ({ columns, rows }) =>
      whileRunning(() => {
        try {
          terminal.resize(columns, rows);
        } catch (error) {
          if (!(error instanceof Error && error.message.includes("EBADF"))) throw error;
        }
      }),
    pause: () => whileRunning(() => terminal.pause()),
    resume: () => whileRunning(() => terminal.resume()),
    close: () =>
      whileRunning(() => {
        isClosed = true;
        terminal.resume();
        terminal.kill();
      }),
    ended,
  };
}
