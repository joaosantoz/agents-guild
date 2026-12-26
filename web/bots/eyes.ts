import type { Face } from "./motion.ts";

// A bot that is stopped or off sleeps.
export const isAsleep = (face: Face): boolean => face === "stopped" || face === "off";

// The line of one eye that isn't open, from its middle and its reach to each side. Null when the eye is open. Only a problem has flat lines.
export function closedEye(face: Face, x: number, y: number, reach: number): string | null {
  if (isAsleep(face)) return `M${x - reach} ${y + 0.2}q${reach} ${reach * 1.5} ${2 * reach} 0`;
  if (face === "problem") return `M${x - reach} ${y}h${2 * reach}`;
  if (face === "done") return `M${x - reach} ${y + reach * 0.5}q${reach} ${-reach * 1.7} ${2 * reach} 0`;
  return null;
}
