import type { ChangedFile, ChangesAnswer } from "../../contract/changes.ts";
import type { Ask } from "../connection.ts";

export type ShownFile = { readonly path: string; readonly description: string };

export type ChangesView =
  | { readonly kind: "reading" }
  | { readonly kind: "message"; readonly text: string }
  | { readonly kind: "files"; readonly files: readonly ShownFile[]; readonly leftOut: string | null };

const failed: ChangesView = { kind: "message", text: "The changes couldn't be read. The server may be away, or the reading took too long." };

const kinds: Readonly<Record<ChangedFile["kind"], string>> = {
  added: "new",
  modified: "changed",
  removed: "removed",
  renamed: "renamed",
  typeChanged: "type changed",
  unverified: "may have changed, a filter of Git keeps it from being checked",
};

function linesText(lines: ChangedFile["lines"]): string {
  if (lines === "binary") return "binary";
  return lines === "notCounted" ? "lines not counted" : `+${lines.added} −${lines.removed}`;
}

function shownFile({ path, previousPath, kind, lines }: ChangedFile): ShownFile {
  return { path: previousPath === null ? path : `${previousPath} → ${path}`, description: `${kinds[kind]} · ${linesText(lines)}` };
}

export function viewOfAnswer(answer: ChangesAnswer): ChangesView {
  if (answer.kind === "unknownBase") return { kind: "message", text: "The base of this task is unknown, so its changes can't be shown." };
  if (answer.kind === "noWorktree") return { kind: "message", text: "The worktree of this task isn't there anymore." };
  const { files, leftOut } = answer;
  if (files.length === 0 && leftOut === 0) return { kind: "message", text: "Nothing changed." };
  const more = leftOut === 1 ? "1 more file isn't listed." : `${leftOut} more files aren't listed.`;
  return { kind: "files", files: files.map(shownFile), leftOut: leftOut > 0 ? more : null };
}

// One reader for one task. Only the answer of its last reading is shown.
export function createChangesReader(ask: Ask, address: string, createdAtMilliseconds: number, onView: (view: ChangesView) => void) {
  let last = 0;
  return async (): Promise<void> => {
    last += 1;
    const reading = last;
    onView({ kind: "reading" });
    const response = await ask(`/api/tasks/${encodeURIComponent(address)}/changes?createdAtMilliseconds=${createdAtMilliseconds}`).catch(() => null);
    const answer = response?.ok ? ((await response.json().catch(() => null)) as ChangesAnswer | null) : null;
    if (reading === last) onView(answer ? viewOfAnswer(answer) : failed);
  };
}
