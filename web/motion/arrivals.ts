import { type Drawn, inPlace, type Mover } from "./mover.ts";
import type { Way } from "./opening.ts";

// "app" is a notice of the app, which never moves.
export type Writer = "user" | "bot" | "app";
export type Item = { readonly key: string; readonly by: Writer };
export type Rise = { readonly way: Way; readonly seconds: number; readonly fades: boolean };

const still: Rise = { way: "still", seconds: 0, fades: false };
const ofUser = 0.35;
const ofBot = 0.45;
const ofQuestion = 0.42;
const fadeOfBot = 0.4;
const fadeAlone = 0.2;
export const longestWay = 160;

// What came after everything that was there. Older messages come before it.
export function newestOf(before: readonly Item[], next: readonly Item[]): readonly Item[] {
  const known = new Set(before.map(({ key }) => key));
  return next.slice(next.findLastIndex(({ key }) => known.has(key)) + 1);
}

export type Moment = {
  readonly way: Way;
  readonly isAtEnd: boolean;
  // The conversation was open and connected before this change.
  readonly isSettled: boolean;
  // The user has text selected here, or scrolls.
  readonly isReading: boolean;
  readonly isSentByHand: boolean;
};

export function riseOf(news: readonly Item[], { way, isAtEnd, isSettled, isReading, isSentByHand }: Moment): Rise {
  const [item, second] = news;
  if (!item || second || !isAtEnd || !isSettled || isReading || item.by === "app") return still;
  if (item.by === "user") return isSentByHand ? { way, seconds: ofUser, fades: false } : still;
  return { way, seconds: ofBot, fades: true };
}

export function riseOfQuestion({ way, isAtEnd, isSettled, isReading }: Moment, tookPlaceOfPermission: boolean): Rise {
  return isAtEnd && isSettled && !isReading && !tookPlaceOfPermission ? { way, seconds: ofQuestion, fades: false } : still;
}

// The box of a question that comes with a message only moves with it. The message is the one that fades.
export function shownOf<Shown>(fresh: readonly Shown[], isQuestion: (one: Shown) => boolean): Shown | undefined {
  return fresh.findLast((one) => !isQuestion(one)) ?? fresh.at(-1);
}

// The conversation is already in its new place, and goes there from where it was seen. "far" is how much it went up.
export function createRiser(mover: Pick<Mover, "piece">) {
  const talk = mover.piece();
  let last: ReturnType<Mover["piece"]> | null = null;

  function fadeIn(element: Drawn, seconds: number): void {
    // The one before is a different message, which goes on alone.
    last = mover.piece();
    last.stop({ ...inPlace, opacity: 0 });
    last.showIn(element);
    last.move({ to: inPlace, seconds, ended: () => {} });
  }

  return {
    rise(whole: Drawn, added: Drawn | null, far: number, { way, seconds, fades }: Rise, ended: () => void): void {
      if (way === "still") return;
      if (way === "fades") return added ? fadeIn(added, fadeAlone) : undefined;
      if (added && fades) fadeIn(added, fadeOfBot);
      talk.showIn(whole);
      talk.goFrom({ down: Math.min(longestWay, talk.down() + far) });
      talk.move({ to: inPlace, seconds, ended });
    },
    finish: (): void => {
      talk.finish();
      last?.finish();
    },
  };
}
