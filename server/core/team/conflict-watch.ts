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
type Compared = { readonly repository: string; readonly one: string; readonly other: string };

const keyOf = (...parts: readonly (string | number)[]): string => JSON.stringify(parts);

function pairsOf<Item>(items: readonly Item[]): readonly (readonly [Item, Item])[] {
  return items.flatMap((one, index) => items.slice(index + 1).map((other) => [one, other] as const));
}

const arePair = (one: CardInWork, other: CardInWork): boolean => one.card !== other.card && one.bot !== other.bot && one.project === other.project;

export function createConflictWatch({ store, reader, repositories, team, now, after, onTold, onChange, onError }: ConflictWatchOptions) {
  // The answers for two commits never change. Only the ones of the last round stay.
  let known: ReadonlyMap<string, readonly string[]> = new Map();
  let firstSeen: ReadonlyMap<string, number> = new Map();
  const failing = new Set<string>();
  let isStopped = false;
  let cancel: (() => void) | null = null;

  function failed(what: string, error: unknown): null {
    if (!isStopped && !failing.has(what)) onError(error);
    failing.add(what);
    return null;
  }

  async function filesOf(cards: readonly CardInWork[]): Promise<{ readonly found: ReadonlyMap<string, readonly string[] | null>; readonly isWhole: boolean }> {
    const end = now() + longestRound;
    const used = new Map<string, readonly string[]>();
    const found = new Map<string, readonly string[] | null>();
    let isWhole = true;

    async function compared({ repository, one, other }: Compared): Promise<readonly string[] | null> {
      if (one === other) return [];
      const key = keyOf(repository, ...[one, other].toSorted());
      const before = used.get(key) ?? known.get(key);
      if (before) used.set(key, before);
      if (before || isStopped || now() >= end) return before ?? null;
      const files = await reader.filesInConflict(repository, one, other).catch((error: unknown) => failed(`${repository} ${key}`, error));
      if (files) used.set(key, files);
      return files;
    }

    // One command of git at a time.
    for (const { path: repository, defaultBase } of repositories) {
      const read = await reader.branchesOf(repository, defaultBase).catch((error: unknown) => failed(repository, error) ?? ("failed" as const));
      if (read === "failed") {
        isWhole = false;
        continue;
      }
      failing.delete(repository);
      if (read === null) continue;
      const heads = read.branches.flatMap(({ branch, commit }): readonly Head[] => {
        const card = cardOfBranch(branch, cards);
        return card ? [{ commit, card }] : [];
      });
      for (const [first, second] of pairsOf(heads)) {
        if (!arePair(first.card, second.card)) continue;
        const [one, other] = first.card.card < second.card.card ? [first, second] : [second, first];
        const files = await compared({ repository, one: one.commit, other: other.commit });
        // A file that conflicts with main will be joined anyway, with or without the other card.
        const withMain = files?.length ? [await compared({ repository, one: read.main, other: one.commit }), await compared({ repository, one: read.main, other: other.commit })] : [];
        const own = files === null || withMain.includes(null) ? null : files.filter((file) => !isLockFile(file) && !withMain.some((list) => list?.includes(file))).map(shownName);
        const key = keyOf(one.card.card, other.card.card);
        const before = found.get(key);
        found.set(key, own === null || before === null ? null : [...new Set([...(before ?? []), ...own])]);
      }
    }
    known = used;
    return { found, isWhole };
  }

  async function round(): Promise<void> {
    const cards = store.cardsInWork();
    const canConflict = pairsOf(cards).some(([one, other]) => arePair(one, other));
    if (!canConflict && !store.hasOpen()) return;
    const { found, isWhole } = canConflict ? await filesOf(cards) : { found: new Map<string, null>(), isWhole: true };
    if (isStopped) return;
    const seenNow = new Map<string, number>();
    const pairs = pairsOf(cards).filter(([one, other]) => arePair(one, other)).map(([one, other]): SeenPair => {
      const key = keyOf(one.card, other.card);
      const files = found.get(key) ?? (found.has(key) || !isWhole ? null : []);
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
