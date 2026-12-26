import type { CardConflictView, OpenPullRequestView, PullRequestChecksView } from "../../contract/board.ts";
import { atText } from "../list/time.ts";
import type { Names } from "./text.ts";

const mostNames = 3;
const numberAtEnd = /\/(?:pull|pulls|merge_requests|pull-requests)\/([1-9]\d{0,9})$/;

// Only an https address becomes a link, whatever is in the history or in the answer of GitHub.
function safeUrl(link: string): URL | null {
  const url = URL.parse(link);
  return url?.protocol === "https:" ? url : null;
}

export function pullRequestName(link: string): { readonly text: string; readonly href: string | null } {
  const url = safeUrl(link);
  if (!url) return { text: link, href: null };
  const number = numberAtEnd.exec(url.pathname)?.[1];
  const name = number === undefined ? "Pull request" : `PR #${number}`;
  return { text: url.hostname === "github.com" ? name : `${name} on ${url.host}`, href: url.href };
}

export function turnText({ waitsFor }: Pick<OpenPullRequestView, "waitsFor">, botName: Names): string {
  if (waitsFor.step === "merge") return "approved, waits for the merge";
  if (waitsFor.bot === null) return `waits for a ${waitsFor.step}`;
  return `waits for the ${waitsFor.step} of ${botName(waitsFor.bot)}`;
}

export function conflictFiles({ files, more }: Pick<CardConflictView, "files" | "more">): { readonly count: string; readonly names: string } {
  const all = files.length + more;
  const left = all - Math.min(files.length, mostNames);
  return { count: all === 1 ? "1 file" : `${all} files`, names: `${files.slice(0, mostNames).join(", ")}${left > 0 ? ` and ${left} more` : ""}` };
}

export type ChecksLine = {
  readonly text: string;
  readonly isFailed: boolean;
  readonly failures: readonly { readonly name: string; readonly href: string | null }[];
  readonly more: number;
  // What is said after the checks, or alone when there are none.
  readonly notes: readonly string[];
};

// Null when there is nothing to say. A last look that brought nothing new says how old the line is.
export function checksLine(checks: PullRequestChecksView, now: number): ChecksLine | null {
  if (checks.kind === "notRead" || (checks.state === "none" && !checks.hasConflict)) return null;
  const { state, failures, hasConflict, readAtMilliseconds, notReadNow } = checks;
  const failed = state === "failed" ? failures : [];
  const conflict = state === "none" ? "Conflicts with its base branch" : "conflicts with its base branch";
  return {
    text: state === "none" ? "" : `Checks ${state}${failed.length ? ": " : ""}`,
    isFailed: state === "failed",
    failures: failed.slice(0, mostNames).map(({ name, link }) => ({ name, href: link === null ? null : (safeUrl(link)?.href ?? null) })),
    more: Math.max(0, failed.length - mostNames),
    notes: [...(hasConflict ? [conflict] : []), ...(notReadNow === null ? [] : [`read ${atText(readAtMilliseconds, now)}`])],
  };
}
