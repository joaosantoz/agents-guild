import type { NotReadBecause, PullRequestLookStore, PullRequestReader, SeenPullRequest } from "../ports/pull-request-looks.ts";
import { type ChecksState, failuresOf, lookAfter, stateOf, textOfNews } from "./pull-request-checks.ts";

export const lookAtPullRequestsEvery = 60_000;
// One that GitHub doesn't show can be of a private repository, or a link with an error.
export const lookAgainAfterNotFound = 60 * 60_000;

export type PullRequestWatchOptions = {
  readonly store: PullRequestLookStore;
  readonly reader: PullRequestReader;
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onTold: () => void;
  readonly onChange: () => void;
  readonly onProblem: (problem: NotReadBecause) => void;
  readonly onError: (error: unknown) => void;
};

export type PullRequestWatch = {
  readonly seen: (link: string) => { readonly last: SeenPullRequest | null; readonly notRead: NotReadBecause | null };
  readonly start: () => void;
  readonly stop: () => void;
};

export type SeenChecks =
  | { readonly kind: "read"; readonly state: ChecksState; readonly failures: ReturnType<typeof failuresOf>; readonly hasConflict: boolean; readonly commit: string; readonly readAtMilliseconds: number; readonly notReadNow: NotReadBecause | null }
  | { readonly kind: "notRead"; readonly because: NotReadBecause | "turnedOff" | null };

export function checksOf(watch: Pick<PullRequestWatch, "seen"> | null, link: string): SeenChecks {
  if (!watch) return { kind: "notRead", because: "turnedOff" };
  const { last, notRead } = watch.seen(link);
  if (!last) return { kind: "notRead", because: notRead };
  const { checks, hasConflict, commit } = last.look;
  return { kind: "read", state: stateOf(checks), failures: failuresOf(checks), hasConflict, commit, readAtMilliseconds: last.readAtMilliseconds, notReadNow: notRead };
}

export function watchPullRequests({ store, reader, now, after, onTold, onChange, onProblem, onError }: PullRequestWatchOptions): PullRequestWatch {
  const notFoundAt = new Map<string, number>();
  // They go last, so one that never answers doesn't hold the others.
  const withoutAnswer = new Set<string>();
  let problem: Exclude<NotReadBecause, "notFound"> | null = null;
  let waitsUntil = 0;
  let isStopped = true;
  let cancel: (() => void) | null = null;

  function follow(next: typeof problem): void {
    if (next === problem) return;
    problem = next;
    if (next) onProblem(next);
    onChange();
  }

  // Says if the next one can be read too. A problem of the token or of GitHub is the same for all.
  async function lookAt({ link, author, look: before }: ReturnType<PullRequestLookStore["open"]>[number]): Promise<boolean> {
    const reading = await reader.read(link);
    if (isStopped) return false;
    withoutAnswer.delete(link);
    if (reading.kind === "notRead") {
      if (reading.because === "notFound") {
        notFoundAt.set(link, now());
        return true;
      }
      if (reading.because === "noAnswer") withoutAnswer.add(link);
      if (reading.because === "waitsForGithub") waitsUntil = reading.untilMilliseconds;
      follow(reading.because);
      return false;
    }
    follow(null);
    notFoundAt.delete(link);
    if (reading.kind === "closed") {
      store.close(link);
      onChange();
      return true;
    }
    const { look, news } = lookAfter(before, reading.now);
    const told = author === null ? [] : news.map((each) => textOfNews(each, link, look));
    store.save(link, look, author !== null && told.length ? { bot: author, texts: told } : null, now());
    if (told.length) onTold();
    if (JSON.stringify(look) !== JSON.stringify(before)) onChange();
    return true;
  }

  async function lookAtAll(): Promise<void> {
    if (now() < waitsUntil) return;
    const isDue = (link: string) => Math.abs(now() - (notFoundAt.get(link) ?? -Infinity)) >= lookAgainAfterNotFound;
    const due = store.open().filter(({ link }) => reader.canRead(link) && isDue(link)).toSorted((one, other) => Number(withoutAnswer.has(one.link)) - Number(withoutAnswer.has(other.link)));
    for (const open of due) if (!(await lookAt(open))) return;
  }

  async function lookAndWait(): Promise<void> {
    try {
      await lookAtAll();
    } catch (error) {
      if (!isStopped) onError(error);
    }
    if (!isStopped) cancel = after(lookAtPullRequestsEvery, () => void lookAndWait());
  }

  return {
    seen: (link) => ({ last: store.seen(link), notRead: problem ?? (notFoundAt.has(link) || !reader.canRead(link) ? "notFound" : null) }),
    start: () => {
      if (!isStopped) return;
      isStopped = false;
      void lookAndWait();
    },
    stop: () => {
      isStopped = true;
      cancel?.();
    },
  };
}
