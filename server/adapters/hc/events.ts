import { parseAddress } from "../../core/ports/address.ts";
import type { Terminal, TerminalChange } from "../../core/ports/terminals.ts";
import { type Fields, fieldsOf, listOf, numberOf, textOf } from "./fields.ts";
import { endOf, endsWithProgramOf, foregroundDirectoryOf, foregroundOf, knownOf, labelsOf, statusOf, terminalOf } from "./records.ts";

type Changes = Partial<Omit<Terminal, "session">>;

function statusChanges({ reported, status, status_ms: changedAt }: Fields): Changes {
  const time = numberOf(changedAt);
  return { hasReportedStatus: knownOf(reported), status: statusOf(status), ...(time === null ? {} : { statusChangedAtMilliseconds: time }) };
}

const updates: Readonly<Record<string, (data: Fields) => Changes>> = {
  status: statusChanges,
  turn: ({ turn }) => ({ turn: numberOf(turn) ?? 0 }),
  title: ({ title }) => ({ title: textOf(title) ?? "" }),
  labels: ({ labels }) => ({ labels: labelsOf(labels) }),
  foreground: (data) => ({ foregroundProgram: foregroundOf(data), foregroundDirectory: foregroundDirectoryOf(data) }),
  keep: ({ keep }) => ({ endsWithProgram: endsWithProgramOf(keep) }),
  lost: () => ({ isProgramRunning: false, processId: null, foregroundProgram: null, foregroundDirectory: null }),
  finished: (data) => ({ isLive: false, end: endOf(data), isProgramRunning: false, processId: null, foregroundProgram: null, foregroundDirectory: null }),
};

const everything = (terminals: readonly unknown[]): TerminalChange => ({ kind: "everything", terminals: terminals.flatMap((record) => terminalOf(record) ?? []) });

function eventChange({ type, terminal, data }: Fields): TerminalChange | null {
  const name = textOf(type) ?? "";
  const address = parseAddress(textOf(terminal) ?? "");
  const fields = fieldsOf(data);
  if (address === null) return null;
  if (name === "removed") return { kind: "removed", address };
  const replacement = terminalOf(name === "labels" ? fields.record : data);
  if (name === "created" && replacement) return { kind: "replaced", terminal: replacement, isNew: true };
  if (["restarted", "labels"].includes(name) && replacement) return { kind: "replaced", terminal: replacement };
  const update = Object.hasOwn(updates, name) ? updates[name] : undefined;
  return update ? { kind: "updated", address, fields: update(fields) } : null;
}

export function createEventReader(): (message: unknown) => TerminalChange | null {
  let snapshotSequence = -1;
  return (message) => {
    const { method, params, ...first } = fieldsOf(message);
    const content = method === undefined ? first : fieldsOf(params);
    const sequence = numberOf(content.seq) ?? Infinity;
    if ((method === undefined || method === "missed") && Array.isArray(content.terminals)) {
      snapshotSequence = numberOf(content.seq) ?? -1;
      return everything(listOf(content.terminals));
    }
    return method === "event" && sequence > snapshotSequence ? eventChange(content) : null;
  };
}
