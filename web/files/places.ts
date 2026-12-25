export type Size = { readonly width: number; readonly height: number };
export type Small = ({ readonly kind: "picture"; readonly blob: Blob } & Size) | ({ readonly kind: "large"; readonly bytes: number } & Size) | { readonly kind: "none"; readonly canAskAgain: boolean };
export type ReadSmall = (bot: number, path: string) => Promise<Small>;

// `drawn` is null while the picture is far from view: only its place stays.
export type Found<Drawn> = ({ readonly kind: "picture"; readonly drawn: Drawn | null } & Size) | Exclude<Small, { readonly kind: "picture" }>;
// `isAlone` is null until the first place opens, and doesn't change after it, or the other pictures would change their size.
export type Shown<Drawn> = { readonly found: readonly (Found<Drawn> | null)[]; readonly isAlone: boolean | null };

const alone: Size = { width: 320, height: 200 };
const besideOthers: Size = { width: 224, height: 140 };

// The whole picture, never larger than it is.
export function smallSize({ width, height }: Size, isAlone: boolean): Size {
  const most = isAlone ? alone : besideOthers;
  const scale = Math.min(1, most.width / width, most.height / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export type TakeTurn = (work: () => Promise<void>) => () => boolean;

// Two works at a time in the whole page. The answer gives up the turn, and says if the work hadn't begun.
export function createTurns(most = 2): TakeTurn {
  const waiting = new Set<() => void>();
  let running = 0;

  function next(): void {
    for (const start of waiting) {
      if (running >= most) return;
      waiting.delete(start);
      running += 1;
      start();
    }
  }

  return (work) => {
    const start = (): void =>
      void work().finally(() => {
        running -= 1;
        next();
      });
    waiting.add(start);
    next();
    return () => waiting.delete(start);
  };
}

type Tools<Drawn> = {
  // One for each picture that loads by itself.
  readonly loads: readonly (() => Promise<Found<Drawn>>)[];
  // The ones of the same paragraph that wait for a click.
  readonly others: number;
  readonly takeTurn: TakeTurn;
  readonly after: (milliseconds: number, work: () => void) => () => void;
  readonly show: (shown: Shown<Drawn>) => void;
  readonly free: (drawn: Drawn) => void;
};

const longestWait = 1000;

// The places of the pictures of one paragraph, which open together.
export function createPlaces<Drawn>({ loads, others, takeTurn, after, show, free }: Tools<Drawn>) {
  const found: (Found<Drawn> | null)[] = loads.map(() => null);
  const asked = new Map<number, () => boolean>();
  let isNear = false;
  let isOpen = false;
  let isAlone: boolean | null = null;
  let stopTimer: (() => void) | null = null;

  function draw(): void {
    if (found.some((one) => one && one.kind !== "none")) isAlone ??= others + found.filter((one) => one?.kind !== "none").length === 1;
    show({ found: [...found], isAlone });
  }

  function open(): void {
    stopTimer?.();
    stopTimer = null;
    isOpen = true;
    draw();
  }

  function take(index: number, answer: Found<Drawn>): void {
    asked.delete(index);
    // Without an answer now, the place that is already there waits for the next time.
    const isKept = answer.kind === "none" && answer.canAskAgain && found[index];
    if (answer.kind === "picture" && answer.drawn !== null && !isNear) {
      free(answer.drawn);
      found[index] = { ...answer, drawn: null };
    } else if (!isKept) found[index] = answer;
    if (isOpen) draw();
    else if (!asked.size) open();
  }

  const isMissing = (one: Found<Drawn> | null | undefined): boolean => !one || (one.kind === "none" && one.canAskAgain) || (one.kind === "picture" && one.drawn === null);

  function near(): void {
    isNear = true;
    loads.forEach((load, index) => {
      if (asked.has(index) || !isMissing(found[index])) return;
      const giveUp = takeTurn(async () => take(index, await load()));
      asked.set(index, giveUp);
    });
    if (!isOpen && asked.size) stopTimer ??= after(longestWait, open);
  }

  function far(): void {
    isNear = false;
    stopTimer?.();
    stopTimer = null;
    for (const [index, giveUp] of asked) if (giveUp()) asked.delete(index);
    const drawn = found.flatMap((one) => (one?.kind === "picture" && one.drawn !== null ? [one.drawn] : []));
    if (!drawn.length) return;
    found.forEach((one, index) => {
      if (one?.kind === "picture") found[index] = { ...one, drawn: null };
    });
    if (isOpen) draw();
    drawn.forEach(free);
  }

  return { near, far };
}
