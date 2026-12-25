import { type Drawn, inPlace, type Piece, type Values } from "./mover.ts";

// "still" shows and hides at once. With less movement, things only fade.
export type Way = "moves" | "fades" | "still";
export type Opened = Drawn & { inert: boolean };

type Options<Element extends Opened> = { readonly piece: Piece; readonly way: () => Way; readonly away: (element: Element) => Partial<Values>; readonly opens: number; readonly closes: number };

const fade = 0.2;

// For something that opens and closes. Vue makes another element each time that it opens, and the piece keeps where the one before was.
export function createOpening<Element extends Opened>({ piece, way, away, opens, closes }: Options<Element>) {
  const hidden = (element: Element, how: Way): Values => ({ ...inPlace, ...(how === "fades" ? { opacity: 0 } : away(element)) });

  return {
    enter(element: Element, done: () => void): void {
      const how = way();
      const wasMoving = piece.isMoving();
      if (how === "still") piece.stop(inPlace);
      else if (!wasMoving) piece.stop(hidden(element, how));
      else if (how === "fades") piece.put({ right: 0, size: 1 });
      piece.showIn(element);
      if (how === "still") return done();
      piece.move({ to: inPlace, seconds: how === "fades" ? fade : opens, ended: done });
    },
    // What closes gets no more clicks and no focus from this moment, also while it still leaves.
    leave(element: Element, done: () => void): void {
      element.inert = true;
      const how = way();
      if (how === "still") {
        piece.stop(inPlace);
        return done();
      }
      if (!piece.isMoving()) piece.stop(inPlace);
      if (how === "fades") piece.put({ right: 0, size: 1 });
      piece.showIn(element);
      piece.move({ to: hidden(element, how), seconds: how === "fades" ? fade : closes, ended: done });
    },
  };
}
