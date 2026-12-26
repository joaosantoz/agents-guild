export type Click = { readonly x: number; readonly y: number; readonly button: unknown; readonly isPointer: boolean };

const millisecondsOfMove = 600;
const near = 24;

// When a line leaves, the next one comes to its place. A second click there was for the button that left.
export function createSamePlace(now: () => number) {
  let last: Click | null = null;
  let movedAt = Number.NEGATIVE_INFINITY;
  return {
    moved: (): void => void (movedAt = now()),
    isStray(click: Click): boolean {
      if (!click.isPointer) return false;
      const isStray = last !== null && click.button !== last.button && Math.hypot(click.x - last.x, click.y - last.y) < near && now() - movedAt < millisecondsOfMove;
      // A third click is compared with the first one too.
      if (!isStray) last = click;
      return isStray;
    },
  };
}
