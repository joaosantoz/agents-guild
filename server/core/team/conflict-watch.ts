import type { CardConflictStore, CardInWork, ConflictFile, SeenPair } from "../ports/card-conflicts.ts";
import type { ConflictReader } from "../ports/conflicts.ts";
import { cardOfBranch, decideNotice, isLockFile, leastConflictTime, shownName } from "./card-conflicts.ts";

export type WatchedRepository = { readonly path: string; readonly defaultBase: string };

export type ConflictWatchOptions = {
  readonly store: CardConflictStore;
  readonly reader: ConflictReader;
  readonly repositories: readonly WatchedRepository[];
  readonly team: string;
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onTold: () => void;
  readonly onChange: () => void;
  readonly onError: (error: unknown) => void;
};

export const timeBetweenRounds = 30_000;
export const longestRound = 60_000;

type Head = { readonly commit: string; readonly card: CardInWork };
type Task = { readonly repository: string; readonly main: string; readonly one: string; readonly other: string; readonly pair: string };

const keyOf = (...parts: readonly (string | number)[]): string => JSON.stringify(parts);

function pairsOf<Item>(items: readonly Item[]): readonly (readonly [Item, Item])[] {
  return items.flatMap((one, index) => items.slice(index + 1).map((other) => [one, other] as const));
}

const arePair = (one: CardInWork, other: CardInWork): boolean => one.card !== other.card && one.bot !== other.bot && one.project === other.project;

export function createConflictWatch({ store, reader, repositories, team, now, after, onTold, onChange, onError }: ConflictWatchOptions) {
  // The answers for two commits never change. Only the ones of the last round stay.
  let known: ReadonlyMap<string, readonly string[]> = new Map();
  // The repositories where each pair conflicts, so only a failure of one of them keeps its notice.
  let origins: ReadonlyMap<string, ReadonlySet<string>> = new Map();
  let late: ReadonlySet<string> = new Set();
  let firstSeen: ReadonlyMap<string, number> = new Map();
  const failing = new Set<string>();
  let isStopped = false;
  let cancel: (() => void) | null = null;

  function failed(what: string, error: unknown): null {
    if (!isStopped && !failing.has(what)) onError(error);
    failing.add(what);
    return null;
  }

  // Null for a pair that this round can't tell about.
  async function filesOf(cards: readonly CardInWork[]): Promise<(pair: string) => readonly string[] | null> {
    const end = now() + longestRound;
    const used = new Map<string, readonly string[]>();
    const unread = new Set<string>();
    const tasks: Task[] = [];

    // One command of git at a time.
    for (const { path: repository, defaultBase } of repositories) {
      const read = await reader.branchesOf(repository, defaultBase).catch((error: unknown) => failed(repository, error) ?? ("failed" as const));
      if (read === "failed") {
        unread.add(repository);
        continue;
      }
      failing.delete(repository);
      if (read === null) continue;
      const heads = read.branches.flatMap(({ branch, commit }): readonly Head[] => {
        const isInOnePlace = read.branches.filter((one) => one.branch === branch).length === 1;
        const card = isInOnePlace ? cardOfBranch(branch, cards) : null;
        return card ? [{ commit, card }] : [];
      });
      for (const [first, second] of pairsOf(heads)) {
        if (!arePair(first.card, second.card)) continue;
        const [one, other] = first.card.card < second.card.card ? [first, second] : [second, first];
        tasks.push({ repository, main: read.main, one: one.commit, other: other.commit, pair: keyOf(one.card.card, other.card.card) });
      }
    }

    let failures = 0;
    async function compared(repository: string, one: string, other: string): Promise<readonly string[] | null> {
      if (one === other) return [];
      const key = keyOf(repository, ...[one, other].toSorted());
      const before = used.get(key) ?? known.get(key);
      if (before) used.set(key, before);
      if (before || isStopped || now() >= end) return before ?? null;
      const files = await reader.filesInConflict(repository, one, other).catch((error: unknown) => failed(key, error));
      if (files === null) failures += 1;
      if (files) used.set(key, files);
      return files;
    }

    const results: { readonly repository: string; readonly pair: string; readonly files: readonly string[] | null }[] = [];
    const lateNow = new Set<string>();
    // The ones that failed go last, so they can't take the whole time of each round from the others.
    const isLate = ({ repository, one, other }: Task) => late.has(keyOf(repository, one, other));
    for (const task of [...tasks.filter((one) => !isLate(one)), ...tasks.filter(isLate)]) {
      const { repository, main, one, other, pair } = task;
      const failuresBefore = failures;
      const files = await compared(repository, one, other);
      // A file that conflicts with main will be joined anyway, with or without the other card.
      const withMain = files?.length ? [await compared(repository, main, one), await compared(repository, main, other)] : [];
      const isKnown = files !== null && !withMain.includes(null);
      if (failures > failuresBefore || (!isKnown && isLate(task))) lateNow.add(keyOf(repository, one, other));
      results.push({ repository, pair, files: isKnown ? files.filter((file) => !isLockFile(file) && !withMain.some((list) => list?.includes(file))).map(shownName) : null });
    }
    late = lateNow;
    known = used;

    const next = new Map<string, ReadonlySet<string>>();
    const found = new Map<string, readonly string[] | null>();
    for (const [one, other] of pairsOf(cards)) {
      const pair = keyOf(one.card, other.card);
      const own = results.filter((result) => result.pair === pair);
      const notKnown = new Set([...unread, ...own.flatMap(({ repository, files }) => (files === null ? [repository] : []))]);
      const before = origins.get(pair);
      const inConflict = own.flatMap(({ repository, files }) => (files?.length ? [repository] : []));
      // After a restart nobody knows where the conflict of a saved notice is.
      const isLost = before || inConflict.length > 0 ? [...notKnown].some((repository) => before?.has(repository)) : notKnown.size > 0;
      if (before || inConflict.length > 0 || !isLost) next.set(pair, new Set([...inConflict, ...[...notKnown].filter((repository) => before?.has(repository))]));
      found.set(pair, isLost ? null : [...new Set(own.flatMap(({ files }) => files ?? []))]);
    }
    origins = next;
    return (pair) => found.get(pair) ?? null;
  }

  async function round(): Promise<void> {
    const cards = store.cardsInWork();
    const canConflict = pairsOf(cards).some(([one, other]) => arePair(one, other));
    if (!canConflict && !store.hasOpen()) return;
    const filesIn = canConflict ? await filesOf(cards) : () => null;
    if (isStopped) return;
    const seenNow = new Map<string, number>();
    const pairs = pairsOf(cards).filter(([one, other]) => arePair(one, other)).map(([one, other]): SeenPair => {
      const key = keyOf(one.card, other.card);
      const files = filesIn(key);
      if (files === null) [...firstSeen].filter(([file]) => file.startsWith(`${key} `)).forEach(([file, since]) => seenNow.set(file, since));
      return { one, other, files: files && files.map((name): ConflictFile => {
        const since = firstSeen.get(`${key} ${name}`) ?? now();
        seenNow.set(`${key} ${name}`, since);
        return { name, isLasting: now() - since >= leastConflictTime };
      }) };
    });
    firstSeen = seenNow;
    const { isChanged, isTold } = store.save(pairs, (pair, saved) => decideNotice(team, pair, saved, now()), now());
    if (isChanged) onChange();
    if (isTold) onTold();
  }

  // The next round is counted from the end of this one, so a slow one never leaves others in a line.
  async function look(): Promise<void> {
    try {
      await round();
      failing.delete("round");
    } catch (error) {
      failed("round", error);
    }
    await reader.clean().catch((error: unknown) => failed("clean", error));
    if (!isStopped) cancel = after(timeBetweenRounds, () => void look());
  }

  return {
    start: () => {
      if (repositories.length === 0) return;
      cancel = after(timeBetweenRounds, () => void look());
      reader.clean().catch((error: unknown) => failed("clean", error));
    },
    stop: () => {
      isStopped = true;
      cancel?.();
    },
  };
}
