import { type ChildProcess, spawn } from "node:child_process";
import type { Readable } from "node:stream";
import { TerminalsError } from "../../core/ports/terminals.ts";
import { fieldsOf, textOf } from "./fields.ts";

export type HcOptions = {
  readonly command: string;
  readonly environment: NodeJS.ProcessEnv;
};

const kinds = ["blocked", "config", "finished", "invalid_params", "machine_unknown", "name_taken", "not_found", "spawn_failed", "status_mismatch", "unavailable"] as const;

export type HcErrorKind = (typeof kinds)[number] | "not_started" | "timeout" | "unknown";

const kindsThatStartNothing: readonly HcErrorKind[] = ["invalid_params", "machine_unknown", "name_taken", "not_started", "spawn_failed"];

export class HcError extends TerminalsError {
  readonly kind: HcErrorKind;

  constructor(kind: HcErrorKind) {
    super(`hc failed: ${kind}`, kindsThatStartNothing.includes(kind));
    this.name = "HcError";
    this.kind = kind;
  }
}

export function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function reportedKind(errorOutput: string): HcErrorKind {
  const kind = textOf(fieldsOf(fieldsOf(jsonOf(errorOutput)).error).kind);
  return kinds.find((known) => known === kind) ?? "unknown";
}

const mostOutput = 64 * 1024 * 1024;

// Each command has a group of its own, so Ctrl+C in the terminal of the server doesn't cut a send.
export function runHc({ command, environment }: HcOptions, options: readonly string[], timeoutMilliseconds: number, signal?: AbortSignal): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const child: ChildProcess = spawn(command, options, { env: environment, detached: true, stdio: ["ignore", "pipe", "pipe"], killSignal: "SIGKILL", ...(signal && { signal }) });
    const { stdout, stderr } = child;
    const timer = setTimeout(() => end("timeout"), timeoutMilliseconds);
    let endedFor: "timeout" | "unknown" | null = null;
    let readErrors = () => "";
    const close = () => {
      clearTimeout(timer);
      stdout?.destroy();
      stderr?.destroy();
    };
    const end = (reason: "timeout" | "unknown") => {
      endedFor ??= reason;
      child.kill("SIGKILL");
      close();
    };
    child.on("error", () => {
      close();
      reject(new HcError(child.pid === undefined ? "not_started" : reportedKind(readErrors())));
    });
    // Without a free descriptor, Node gives a child without its streams.
    if (!stdout || !stderr) return;
    const textOfStream = (stream: Readable) => {
      const parts: string[] = [];
      let size = 0;
      stream.setEncoding("utf8").on("data", (part: string) => {
        size += Buffer.byteLength(part);
        if (size > mostOutput) return end("unknown");
        return parts.push(part);
      });
      return () => parts.join("");
    };
    const readOutput = textOfStream(stdout);
    readErrors = textOfStream(stderr);
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0 && endedFor !== "unknown") return resolve(jsonOf(readOutput()));
      return reject(new HcError(endedFor ?? reportedKind(readErrors())));
    });
  });
}
