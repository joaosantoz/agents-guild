import type { Step } from "./motion.ts";

type Curve = readonly [x1: number, y1: number, x2: number, y2: number];
// In pixels, and in degrees.
export type Place = readonly [across: number, down: number, turn: number];
type Frame = { readonly offset: number; readonly transform: string; readonly easing?: string };
export type Drawn = { readonly keyframes: Frame[]; readonly milliseconds: number };

const glide: Curve = [0.22, 1, 0.36, 1];
const easeOut: Curve = [0, 0, 0.58, 1];
const blinkMilliseconds = 270;
const closed = { scale: 0.1, at: 0.4 };

const css = (curve: Curve): string => `cubic-bezier(${curve.map((one) => Number(one.toFixed(5))).join(", ")})`;
export const glideEasing = css(glide);

// A curve from 0 to 1 with the two points in the middle. With the same number three times it gives the point of the curve there, and with two numbers it gives the points of the piece between them.
const curveAt = (first: number, second: number, one: number, two: number, three: number): number =>
  first * (one * (1 - two) * (1 - three) + (1 - one) * two * (1 - three) + (1 - one) * (1 - two) * three) +
  second * (one * two * (1 - three) + one * (1 - two) * three + (1 - one) * two * three) +
  one * two * three;
const pointOf = (first: number, second: number, at: number): number => curveAt(first, second, at, at, at);

function whereIs(first: number, second: number, value: number): number {
  let [low, high] = [0, 1];
  for (let turn = 0; turn < 40; turn += 1) {
    const middle = (low + high) / 2;
    if (pointOf(first, second, middle) < value) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

// A piece of a curve is a curve too.
function pieceOf([x1, y1, x2, y2]: Curve, from: number, to: number): string {
  const middles = (first: number, second: number): readonly [number, number] => {
    const [start, end] = [pointOf(first, second, from), pointOf(first, second, to)];
    return [(curveAt(first, second, from, from, to) - start) / (end - start), (curveAt(first, second, from, to, to) - start) / (end - start)];
  };
  const [[ax, bx], [ay, by]] = [middles(x1, x2), middles(y1, y2)];
  return css([ax, ay, bx, by]);
}

export const drawPlace = ([across, down, turn]: Place): string => `translate(${across.toFixed(3)}px, ${down.toFixed(3)}px) rotate(${turn.toFixed(3)}deg)`;
const lengthOf = (steps: readonly Step[]): number => steps.reduce((sum, { milliseconds }) => sum + milliseconds, 0);

// Each step glides from where the one before left the part, also when it had no time to arrive.
export function glideOver(steps: readonly Step[], from: Place, glideMilliseconds: number, target: (step: Step) => Place): Drawn & { readonly end: Place } {
  const whole = lengthOf(steps);
  const keyframes: Frame[] = [];
  let [now, passed] = [from, 0];
  for (const step of steps) {
    const part = Math.min(1, step.milliseconds / glideMilliseconds);
    const at = part === 1 ? 1 : whereIs(glide[0], glide[2], part);
    const way = part === 1 ? 1 : pointOf(glide[1], glide[3], at);
    keyframes.push({ offset: passed / whole, transform: drawPlace(now), easing: part === 1 ? glideEasing : pieceOf(glide, 0, at) });
    const [across, down, turn] = target(step);
    now = [now[0] + (across - now[0]) * way, now[1] + (down - now[1]) * way, now[2] + (turn - now[2]) * way];
    if (step.milliseconds > glideMilliseconds) keyframes.push({ offset: (passed + glideMilliseconds) / whole, transform: drawPlace(now), easing: "linear" });
    passed += step.milliseconds;
  }
  return { keyframes: [...keyframes, { offset: 1, transform: drawPlace(now) }], milliseconds: whole, end: now };
}

// Where the turn begins depends on where the one before ended. After three turns it no longer changes.
export function glideForEver(turn: readonly Step[], glideMilliseconds: number, target: (step: Step) => Place): Drawn {
  const { end } = glideOver([...turn, ...turn, ...turn], [0, 0, 0], glideMilliseconds, target);
  return glideOver(turn, end, glideMilliseconds, target);
}

const open = "scaleY(1)";
const closing = whereIs(easeOut[1], easeOut[3], closed.at);
const closingEnds = pointOf(easeOut[0], easeOut[2], closing);

// When each blink begins. One that was already going on, for `since` milliseconds, ends before another begins.
function blinksIn(steps: readonly Step[], since: number | null): readonly number[] {
  const begins = steps.map((_, index) => lengthOf(steps.slice(0, index)));
  const next = begins.filter((begin, index) => steps[index]?.blinks && (since === null || begin >= blinkMilliseconds - since));
  return since === null ? next : [-since, ...next];
}

// For how long the lids are in the middle of a blink, or null when they are open.
export function blinkAt(steps: readonly Step[], since: number | null, passed: number): number | null {
  const begin = blinksIn(steps, since).find((one) => passed >= one && passed < one + blinkMilliseconds);
  return begin === undefined ? null : passed - begin;
}

export function blinkOver(steps: readonly Step[], since: number | null = null): Drawn {
  const milliseconds = Math.max(lengthOf(steps), since === null ? 0 : blinkMilliseconds - since);
  const keyframes = blinksIn(steps, since).flatMap((begin): readonly Frame[] => {
    const shown = Math.max(0, begin);
    const from = whereIs(easeOut[0], easeOut[2], (shown - begin) / blinkMilliseconds);
    const way = pointOf(easeOut[1], easeOut[3], from);
    const end: Frame = { offset: (begin + blinkMilliseconds) / milliseconds, transform: open };
    if (way >= closed.at) return [{ offset: 0, transform: `scaleY(${closed.scale + ((1 - closed.scale) * (way - closed.at)) / (1 - closed.at)})`, easing: pieceOf(easeOut, from, 1) }, end];
    return [
      { offset: shown / milliseconds, transform: `scaleY(${1 - ((1 - closed.scale) * way) / closed.at})`, easing: pieceOf(easeOut, from, closing) },
      { offset: (begin + closingEnds * blinkMilliseconds) / milliseconds, transform: `scaleY(${closed.scale})`, easing: pieceOf(easeOut, closing, 1) },
      end,
    ];
  });
  return { keyframes: [...(since === null ? [{ offset: 0, transform: open }] : []), ...keyframes, { offset: 1, transform: open }], milliseconds };
}
