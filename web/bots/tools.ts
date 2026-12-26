import type { BotClass } from "../../contract/team.ts";
import type { Face } from "./motion.ts";

// All in the square of 64 units of the drawings, and in degrees. `at` is a part of the turn.
type Step = { readonly at: number; readonly across?: number; readonly down?: number; readonly turn?: number; readonly wide?: number; readonly high?: number };
type Moves = { readonly turnsAt: readonly [x: number, y: number]; readonly steps: readonly Step[]; readonly milliseconds: number };
// `shape` is what moves, and `leaves` is what goes out of the body with it. A cut goes around the strips of the body that are beside the tool. The shield of the Warrior is only painted again over the body.
export type Tool = Moves & ({ readonly part: "body"; readonly shape: string; readonly leaves: string | null; readonly isOverHat?: true } | { readonly part: "hat" });
type Frame = { readonly offset: number; readonly transform: string; readonly easing: string };
export type ToolCourse = { readonly start: { readonly keyframes: Frame[]; readonly milliseconds: number }; readonly turn: { readonly keyframes: Frame[]; readonly milliseconds: number } };

export const backMilliseconds = 300;

const rest = (at: number): Step => ({ at });
const tap = [rest(0), { at: 0.16, down: -6, turn: 7 }, { at: 0.26, down: 1 }, rest(0.32), rest(1)];
const guard = [rest(0), { at: 0.18, across: -3, down: -2, wide: 1.16, high: 1.16 }, { at: 0.3, wide: 1.02, high: 1.02 }, rest(0.56), rest(1)];
const draw = [rest(0), { at: 0.3, across: 4, wide: 1.35 }, { at: 0.38, across: -1, wide: 0.9 }, rest(0.6), rest(1)];
const strike = [rest(0), ...[0, 0.5].flatMap((from) => [{ at: from + 0.12, turn: 16 }, { at: from + 0.2, turn: -24 }, { at: from + 0.24, turn: -20 }, rest(from + 0.3)]), rest(1)].toSorted((one, other) => one.at - other.at);
const strum = [rest(0), { at: 0.1, turn: 9 }, { at: 0.2, turn: -7 }, { at: 0.3, turn: 9 }, { at: 0.4, turn: -7 }, { at: 0.5, turn: 9 }, rest(0.6), rest(1)];
const flip = [rest(0), { at: 0.22, down: -9, turn: 180 }, { at: 0.44, turn: 360 }, { at: 1, turn: 360 }];
const crown = [rest(0), { at: 0.14, down: -6, turn: -6 }, rest(0.28), { at: 0.36, down: -2 }, rest(0.44), rest(1)];
// It begins and ends in the middle, so the hat never jumps to a side.
const sway = [rest(0), { at: 0.25, turn: 5 }, { at: 0.75, turn: -5 }, rest(1)];

const circle = (x: number, y: number, radius: number): string => `M${x - radius} ${y}a${radius} ${radius} 0 1 0 ${2 * radius} 0a${radius} ${radius} 0 1 0 ${-2 * radius} 0Z`;
const cut = (shape: string) => ({ part: "body", shape, leaves: shape }) as const;
const neck = "M52 47L57 24L65 25L59 48Z";

export const tools: Readonly<Record<BotClass, Tool>> = {
  mage: { ...cut("M49.6-20H90V90H51V52.5H49.6V41.5H51V28H49.6Z"), turnsAt: [54, 60], steps: tap, milliseconds: 1700 },
  warrior: { part: "body", shape: circle(49.3, 54, 12.4), leaves: null, turnsAt: [49, 54], steps: guard, milliseconds: 1600 },
  hunter: { ...cut("M49.4 20H90V90H49.4Z"), turnsAt: [50, 48], steps: draw, milliseconds: 1700 },
  master: { part: "hat", turnsAt: [31, 32], steps: crown, milliseconds: 1600 },
  smith: { ...cut("M46.6 20H90V90H49.7V37H46.6Z"), isOverHat: true, turnsAt: [54, 60], steps: strike, milliseconds: 1700 },
  bard: { part: "body", shape: circle(52, 54, 10) + neck, leaves: neck, turnsAt: [52, 54], steps: strum, milliseconds: 1800 },
  druid: { part: "hat", turnsAt: [31, 32], steps: sway, milliseconds: 1500 },
  rogue: { ...cut("M51 28H90V90H51V57H49V49H51Z"), turnsAt: [55, 50], steps: flip, milliseconds: 1900 },
  healer: { ...cut("M48.6-20H90V90H50.4V30H48.6Z"), turnsAt: [56, 60], steps: tap, milliseconds: 1800 },
  apprentice: { part: "hat", turnsAt: [31, 32], steps: crown, milliseconds: 1500 },
};

export const isBusy = (face: Face): boolean => face === "thinks" || face === "works";

// The point that the CSS of each part turns around: the middle of the picture, and the one of a hat that leans.
const centers = { body: [32, 32], hat: [32, 22] } as const;

// The point where the tool turns is in the movement itself, so the CSS stays the same for every class.
function drawStep({ part, turnsAt: [x, y] }: Tool, { across = 0, down = 0, turn = 0, wide = 1, high = 1 }: Step, unit: number): string {
  const [left, top] = [(x - centers[part][0]) * unit, (y - centers[part][1]) * unit].map((pixels) => pixels.toFixed(3));
  return `translate(${left}px, ${top}px) translate(${(across * unit).toFixed(3)}px, ${(down * unit).toFixed(3)}px) rotate(${turn}deg) scale(${wide}, ${high}) translate(${-Number(left)}px, ${-Number(top)}px)`;
}

// The turns of a bot begin at moments of its own, the same in all its pictures, so two bots never strike together.
// The way there goes from where the part is to its place, and waits for the next turn.
export function toolCourse(tool: Tool, bot: number, size: number, from: string, now: number): ToolCourse {
  const unit = size / 64;
  const { milliseconds } = tool;
  const untilNext = milliseconds - ((now + bot * 0.37 * milliseconds) % milliseconds);
  const wait = untilNext < backMilliseconds ? untilNext + milliseconds : untilNext;
  const still = drawStep(tool, rest(0), unit);
  return {
    start: { keyframes: [{ offset: 0, transform: from === "none" ? still : from, easing: "ease-out" }, { offset: backMilliseconds / wait, transform: still, easing: "linear" }, { offset: 1, transform: still, easing: "linear" }], milliseconds: wait },
    turn: { keyframes: tool.steps.map((step) => ({ offset: step.at, transform: drawStep(tool, step, unit), easing: "ease" })), milliseconds },
  };
}
