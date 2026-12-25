import { type Drawn, inPlace, type Mover } from "./mover.ts";
import type { Way } from "./opening.ts";

// "left" is where the eye sees it now, with its movement.
export type Slid = { readonly element: Drawn; readonly left: () => number };

const smallest = 0.5;

// What changes its place at once and then goes there from where it was seen. Each one has its own way to go, and all of them arrive together.
export function createSlide(mover: Pick<Mover, "piece">, most: number) {
  const pieces = Array.from({ length: most }, () => ({ piece: mover.piece(), shown: null as Drawn | null }));
  let before: readonly { readonly slid: Slid; readonly left: number }[] = [];

  const stop = (): void => pieces.forEach(({ piece }) => piece.stop(inPlace));

  return {
    stop,
    hold: (all: readonly Slid[]): void => void (before = all.slice(0, most).map((slid) => ({ slid, left: slid.left() }))),
    go: (way: Way, seconds: number): void => {
      if (way !== "moves") return stop();
      const ways = before.map(({ slid, left }) => ({ element: slid.element, away: left - slid.left() }));
      before = [];
      for (const [index, { element, away }] of ways.entries()) {
        const own = pieces[index];
        if (!own) continue;
        if (own.shown !== element) own.piece.stop(inPlace);
        own.shown = element;
        own.piece.showIn(element);
        if (Math.abs(away) < smallest && !own.piece.isMoving()) continue;
        own.piece.shift(away);
        own.piece.move({ to: inPlace, seconds, ended: () => {} });
      }
    },
  };
}
