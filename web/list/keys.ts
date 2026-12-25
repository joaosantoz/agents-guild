export function nextKey(keys: readonly string[], from: string, pressed: string): string | null {
  const at = keys.indexOf(from);
  const wanted = new Map([["ArrowDown", Math.min(at + 1, keys.length - 1)], ["ArrowUp", Math.max(at - 1, 0)], ["Home", 0], ["End", keys.length - 1]]).get(pressed);
  return wanted === undefined ? null : (keys[wanted] ?? null);
}
