import { parseAddress } from "../../core/ports/address.ts";
import type { Known, MachineLink, ReportedStatus, Terminal, TerminalEnd } from "../../core/ports/terminals.ts";
import { fieldsOf, listOf, numberOf, textOf } from "./fields.ts";

const states = ["working", "blocked", "error", "done", "idle"] as const;
const endings = new Map<unknown, TerminalEnd["reason"]>([
  ["exited", "exited"],
  ["killed", "killed"],
  ["server_stop", "serverStopped"],
  ["stopped_by_restart", "serverDied"],
]);
const links = new Map<unknown, MachineLink["state"]>([
  ["connected", "connected"],
  ["connecting", "connecting"],
  ["needs_login", "needsLogin"],
  ["unreachable", "unreachable"],
]);

export function knownOf(value: unknown): Known {
  return typeof value === "boolean" ? value : "unknown";
}

export function endsWithProgramOf(keep: unknown): Known {
  return typeof keep === "boolean" ? !keep : "unknown";
}

function isProgramRunningOf(pid: unknown): Known {
  if (pid === null) return false;
  return typeof pid === "number" ? true : "unknown";
}

export function statusOf(value: unknown): ReportedStatus | null {
  if (value === null || value === undefined) return null;
  const { state, app, kind, msg } = fieldsOf(value);
  return { state: states.find((known) => known === state) ?? "unknown", program: textOf(app), blockedKind: textOf(kind), message: textOf(msg) };
}

export function labelsOf(value: unknown): Terminal["labels"] {
  return Object.fromEntries(Object.entries(fieldsOf(value)).flatMap(([name, label]) => (typeof label === "string" ? [[name, label]] : [])));
}

export function foregroundOf(value: unknown): string | null {
  return textOf(fieldsOf(value).name);
}

export function foregroundDirectoryOf(value: unknown): string | null {
  return textOf(fieldsOf(value).cwd);
}

export function endOf(value: unknown): TerminalEnd {
  const { reason, exit_code: exitCode } = fieldsOf(value);
  return { reason: endings.get(reason) ?? "unknown", exitCode: numberOf(exitCode) };
}

export function terminalOf(value: unknown): Terminal | null {
  const record = fieldsOf(value);
  const address = parseAddress(textOf(record.address) ?? "");
  const createdAtMilliseconds = numberOf(record.created_ms);
  if (address === null || createdAtMilliseconds === null) return null;
  return {
    session: { address, createdAtMilliseconds },
    isLive: record.state === "live",
    end: record.state === "finished" ? endOf(record) : null,
    endsWithProgram: endsWithProgramOf(record.keep),
    isProgramRunning: isProgramRunningOf(record.pid),
    processId: numberOf(record.pid),
    name: textOf(record.name),
    title: textOf(record.title) ?? "",
    directory: textOf(record.cwd) ?? "",
    command: listOf(record.argv).flatMap((item) => textOf(item) ?? []),
    foregroundProgram: foregroundOf(record.foreground),
    foregroundDirectory: foregroundDirectoryOf(record.foreground),
    labels: labelsOf(record.labels),
    hasReportedStatus: knownOf(record.reported),
    status: statusOf(record.status),
    statusChangedAtMilliseconds: numberOf(record.status_ms),
    turn: numberOf(record.turn) ?? 0,
  };
}

export function machinesOf(value: unknown): readonly MachineLink[] {
  return listOf(fieldsOf(value).machines).map(fieldsOf).flatMap(({ name, state }) => {
    const text = textOf(name);
    return text === null ? [] : [{ name: text, state: links.get(state) ?? "unknown" }];
  });
}
