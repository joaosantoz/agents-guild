import type { Line } from "../ports/deliveries.ts";
import type { BackgroundView } from "./background.ts";
import { isKnownSoon, waitForWorks } from "./model-rules.ts";

export const longestModelHold = 30_000;

export type SeenWorks = { readonly background?: BackgroundView; readonly stoppedSinceMilliseconds?: number | null };
export type ModelHold = { readonly untilMilliseconds: number | null };

// Only for a stopped bot. The time counts from saved hours, so a server that starts again doesn't hold the queue for longer.
export function modelHoldOf({ modelChange, open, lastTurns }: Pick<Line, "modelChange" | "open" | "lastTurns">, { background, stoppedSinceMilliseconds = null }: SeenWorks, now: number): ModelHold | null {
  if (!modelChange) return null;
  if (modelChange.kind === "changing") return { untilMilliseconds: null };
  if (open || !background || (waitForWorks(modelChange.accepts, background) && !isKnownSoon(background))) return null;
  // The clock of another machine can be ahead, and an hour that didn't come yet would hold the queue until then.
  const starts = [modelChange.askedAtMilliseconds, lastTurns[0]?.endedAtMilliseconds ?? null, stoppedSinceMilliseconds].filter((time) => time !== null && time <= now);
  const untilMilliseconds = Math.max(...starts.map(Number)) + longestModelHold;
  return now < untilMilliseconds ? { untilMilliseconds } : null;
}
