import { type ChildProcess, spawn, type SpawnOptions } from "node:child_process";
import { Readable } from "node:stream";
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

export type StartedHc = { readonly child: ChildProcess; readonly output: Readable; readonly errorOutput: Readable };

// The only place that starts hc. Without a free descriptor, Node gives a child without its streams and tells it in "error": here the streams are then empty, and that event always has a listener, because without one it stops the server.
export function startHc({ command, environment }: HcOptions, words: readonly string[], errors: "pipe" | "ignore", options: Pick<SpawnOptions, "detached" | "killSignal" | "signal"> = {}): StartedHc {
  const child: ChildProcess = spawn(command, words, { ...options, env: environment, stdio: ["ignore", "pipe", errors] });
  child.on("error", () => undefined);
  return { child, output: child.stdout ?? Readable.from([]), errorOutput: child.stderr ?? Readable.from([]) };
}

// Each command has a group of its own, so Ctrl+C in the terminal of the server doesn't cut a send.
export function runHc(options: HcOptions, words: readonly string[], timeoutMilliseconds: number, signal?: AbortSignal): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const { child, output: stdout, errorOutput: stderr } = startHc(options, words, "pipe", { detached: true, killSignal: "SIGKILL", ...(signal && { signal }) });
    const timer = setTimeout(() => end("timeout"), timeoutMilliseconds);
    let endedFor: "timeout" | "unknown" | null = null;
    const output: string[] = [];
    const errors: string[] = [];
    const close = () => {
      clearTimeout(timer);
      stdout.destroy();
      stderr.destroy();
    };
    const end = (reason: "timeout" | "unknown") => {
      endedFor ??= reason;
      child.kill("SIGKILL");
      close();
    };
    child.on("error", () => {
      close();
      reject(new HcError(child.pid === undefined ? "not_started" : reportedKind(errors.join(""))));
    });
    const read = (stream: Readable, parts: string[]) => {
      let size = 0;
      stream.setEncoding("utf8").on("data", (part: string) => {
        size += Buffer.byteLength(part);
        if (size > mostOutput) return end("unknown");
        return parts.push(part);
      });
    };
    read(stdout, output);
    read(stderr, errors);
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0 && endedFor !== "unknown") return resolve(jsonOf(output.join("")));
      return reject(new HcError(endedFor ?? reportedKind(errors.join(""))));
    });
  });
}
