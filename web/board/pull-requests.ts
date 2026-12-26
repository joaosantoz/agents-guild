import type { CardConflictView, OpenPullRequestView } from "../../contract/board.ts";
import type { Names } from "./text.ts";

const mostFiles = 3;
const numberAtEnd = /\/(?:pull|pulls|merge_requests|pull-requests)\/([1-9]\d{0,9})$/;

// Only an https address becomes a link, whatever is in the history.
export function pullRequestName(link: string): { readonly text: string; readonly href: string | null } {
  const url = URL.parse(link);
  if (url?.protocol !== "https:") return { text: link, href: null };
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
  const left = all - Math.min(files.length, mostFiles);
  return { count: all === 1 ? "1 file" : `${all} files`, names: `${files.slice(0, mostFiles).join(", ")}${left > 0 ? ` and ${left} more` : ""}` };
}
