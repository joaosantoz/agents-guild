import { execFile } from "node:child_process";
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

export function runHc({ command, environment }: HcOptions, options: readonly string[], timeoutMilliseconds: number, signal?: AbortSignal): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const child = execFile(command, options, { env: environment, timeout: timeoutMilliseconds, killSignal: "SIGKILL", ...(signal && { signal }), maxBuffer: 64 * 1024 * 1024 }, (error, output, errorOutput) => {
      if (!error) return resolve(jsonOf(output));
      if (child.pid === undefined) return reject(new HcError("not_started"));
      return reject(new HcError(error.killed ? "timeout" : reportedKind(errorOutput)));
    });
    child.stdin?.on("error", () => undefined);
    child.stdin?.end();
  });
}
