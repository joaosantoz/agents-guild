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
export const ofClosing = 0.35;
const fadeOfBot = 0.4;
const fadeAlone = 0.2;
export const longestWay = 160;

// What came after everything that was already seen. Older messages come before it.
export function newestOf(seen: ReadonlySet<string>, next: readonly Item[]): readonly Item[] {
  return next.slice(next.findLastIndex(({ key }) => seen.has(key)) + 1);
}

export type Moment = {
  readonly way: Way;
  readonly isAtEnd: boolean;
  // The conversation was open and connected before this change.
  readonly isSettled: boolean;
  // The user has text selected here, or scrolls.
  readonly isReading: boolean;
  readonly isSentByHand: boolean;
  // The box of a permission is in the conversation, or was there until this change, or the one of a question was already there. Their buttons never leave their place.
  readonly hasPermission: boolean;
};

export function riseOf(news: readonly Item[], { way, isAtEnd, isSettled, isReading, isSentByHand, hasPermission }: Moment): Rise {
  const [item, second] = news;
  if (!item || second || !isAtEnd || !isSettled || isReading || hasPermission || item.by === "app") return still;
  if (item.by === "user") return isSentByHand ? { way, seconds: ofUser, fades: false } : still;
  return { way, seconds: ofBot, fades: true };
}

export function riseOfQuestion({ way, isAtEnd, isSettled, isReading, hasPermission }: Moment): Rise {
  return isAtEnd && isSettled && !isReading && !hasPermission ? { way, seconds: ofQuestion, fades: false } : still;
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
      talk.goFrom({ down: Math.max(-longestWay, Math.min(longestWay, talk.down() + far)) });
      talk.move({ to: inPlace, seconds, ended });
    },
    finish: (): void => {
      talk.finish();
      last?.finish();
    },
  };
}
