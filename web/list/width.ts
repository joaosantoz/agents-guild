import { isNarrow, type Side } from "./order.ts";

export type ListSize = { readonly isSmall: boolean; readonly width: number };

export const onlyPictures = 68;
export const smallest = 220;
export const usual = 300;
export const longest = 400;
const middle = 400;
const profile = 300;
// The space between the two keeps the list from blinking when the hand stops there.
const closesBelow = 138;
const opensAbove = 150;
const [step, longStep] = [10, 40];
const widthKey = "agents-guild.list-width";

export function storedWidth(storage: Pick<Storage, "getItem">): number {
  const saved = storage.getItem(widthKey) ?? "";
  const width = /^\d+$/.test(saved) ? Number(saved) : usual;
  return width >= smallest && width <= longest ? width : usual;
}

export const saveWidth = (width: number, storage: Pick<Storage, "setItem">): void => storage.setItem(widthKey, String(width));

// The terminal and the file have half of what the list leaves.
function roomFor(windowWidth: number, side: Side): number {
  if (side === "profile") return windowWidth - profile - middle;
  return windowWidth - (side === null ? middle : middle * 2);
}

export const longestIn = (windowWidth: number, side: Side): number => (isNarrow(windowWidth) ? usual : Math.min(longest, Math.max(smallest, roomFor(windowWidth, side))));

const within = (width: number, most: number): number => Math.round(Math.min(most, Math.max(smallest, width)));

// `wanted` is where the hand is, which can be beyond the limits.
export function draggedTo(wanted: number, { isSmall, width }: ListSize, most: number): ListSize {
  if (wanted < closesBelow || (isSmall && wanted <= opensAbove)) return { isSmall: true, width };
  return { isSmall: false, width: within(wanted, most) };
}

// Null is a key that isn't for the edge.
export function keyedTo(key: string, isLong: boolean, { isSmall, width }: ListSize, most: number): ListSize | null {
  const by = isLong ? longStep : step;
  if (key === "Home") return { isSmall: true, width };
  if (key === "End") return { isSmall: false, width: most };
  if (key === "ArrowRight") return { isSmall: false, width: isSmall ? smallest : within(width + by, most) };
  if (key !== "ArrowLeft") return null;
  return isSmall || width <= smallest ? { isSmall: true, width } : { isSmall: false, width: within(width - by, most) };
}

export const sizeText = ({ isSmall, width }: ListSize): string => (isSmall ? "Only the pictures" : `${width} pixels`);
