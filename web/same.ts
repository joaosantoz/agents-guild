const contentOf = (value: unknown): string => JSON.stringify(value instanceof Map ? [...value] : value);

// The value of before when the next one says the same, so that who draws it has nothing to do.
export function keepSame<Value>(before: Value | undefined, next: Value): Value {
  return before !== undefined && contentOf(before) === contentOf(next) ? before : next;
}

// The list of before when it has the same items in the same order.
export function keepSameList<Item>(before: readonly Item[] | undefined, next: readonly Item[]): readonly Item[] {
  return before?.length === next.length && next.every((item, index) => item === before[index] || contentOf(item) === contentOf(before[index])) ? before : next;
}

export function keepSameSet<Item>(before: ReadonlySet<Item> | undefined, next: ReadonlySet<Item>): ReadonlySet<Item> {
  return before?.size === next.size && [...next].every((item) => before.has(item)) ? before : next;
}
