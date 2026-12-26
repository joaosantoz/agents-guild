import type { CardChange, PullRequestAction, PullRequestWrite } from "../ports/board.ts";

export const longestLink = 300;

export type LinkProblem = { readonly kind: "linkRefused"; readonly problem: "notHttps" | "hasUser" | "tooLong" };
export type PullRequestProblem = LinkProblem | { readonly kind: "ownReview" | "alreadyMerged" };
export type PullRequestRequest = { readonly bot: number; readonly action: PullRequestAction; readonly link: string; readonly reviewer: number | null; readonly reason: string | null };

export type OpenPullRequest = {
  readonly link: string;
  readonly number: number | null;
  readonly openedBy: number | null;
  readonly reviewer: number | null;
  readonly last: { readonly action: Exclude<PullRequestAction, "merged">; readonly bot: number; readonly createdAtMilliseconds: number };
  // Without a bot, nobody said who it is.
  readonly waitsFor: { readonly step: "review" | "correction"; readonly bot: number | null } | { readonly step: "merge" };
};

const requestPath = /^(.*\/(?:pull|pulls|merge_requests|pull-requests)\/([1-9]\d{0,9}))(?:\/.*)?$/;

export const numberOfLink = (link: string): number | null => {
  const number = requestPath.exec(new URL(link).pathname)?.[2];
  return number === undefined ? null : Number(number);
};

// Two links to the same pull request, such as the one of its files, become the same text.
export function plainLink(given: string): string | LinkProblem {
  const refused = (problem: LinkProblem["problem"]): LinkProblem => ({ kind: "linkRefused", problem });
  const url = URL.parse(given);
  if (url?.protocol !== "https:") return refused("notHttps");
  if (url.username || url.password) return refused("hasUser");
  const link = `${url.origin}${requestPath.exec(url.pathname)?.[1] ?? url.pathname.replace(/\/+$/, "")}`;
  return link.length > longestLink ? refused("tooLong") : link;
}

const actionsOf = (history: readonly CardChange[], link: string) => history.filter(({ field, previous }) => field === "pull_request" && previous === link);

export function decidePullRequest(history: readonly CardChange[], { bot, action, link: given, reviewer, reason }: PullRequestRequest): PullRequestWrite | PullRequestProblem | { readonly kind: "unchanged" } {
  const link = plainLink(given);
  if (typeof link !== "string") return link;
  if (reviewer === bot) return { kind: "ownReview" };
  const last = actionsOf(history, link).at(-1);
  const isSame = last?.value === action && last.author.kind === "bot" && last.author.bot === bot && (reviewer === null || last.reviewer === reviewer) && last.reason === reason;
  if (isSame) return { kind: "unchanged" };
  // A merge that was told by mistake is taken back by opening it again.
  if (last?.value === "merged" && action !== "opened") return { kind: "alreadyMerged" };
  return { kind: "addAction", bot, action, link, reviewer, reason };
}

function following(before: OpenPullRequest | undefined, { author, value, reviewer, createdAtMilliseconds }: CardChange, link: string): OpenPullRequest | null {
  if (author.kind !== "bot" || value === "merged") return null;
  const action = value as OpenPullRequest["last"]["action"];
  const last = { action, bot: author.bot, createdAtMilliseconds };
  const shared = { link, number: numberOfLink(link), last };
  if (action === "opened") {
    const reviewedBy = reviewer ?? before?.reviewer ?? null;
    return { ...shared, openedBy: author.bot, reviewer: reviewedBy, waitsFor: { step: "review", bot: reviewedBy } };
  }
  const people = { openedBy: before?.openedBy ?? null, reviewer: before?.reviewer ?? author.bot };
  return { ...shared, ...people, waitsFor: action === "returned" ? { step: "correction", bot: people.openedBy } : { step: "merge" } };
}

export function openPullRequests(history: readonly CardChange[]): readonly OpenPullRequest[] {
  const open = history.reduce<ReadonlyMap<string, OpenPullRequest>>((known, change) => {
    if (change.field !== "pull_request" || change.previous === null) return known;
    const next = following(known.get(change.previous), change, change.previous);
    const others = [...known].filter(([link]) => link !== change.previous);
    return new Map(next ? [...others, [next.link, next]] : others);
  }, new Map());
  return [...open.values()].toSorted((one, other) => (one.number ?? 0) - (other.number ?? 0));
}
