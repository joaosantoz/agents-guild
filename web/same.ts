const contentOf = (value: unknown): string => JSON.stringify(value instanceof Map ? [...value] : value);

// The value of before when the next one says the same, so that who draws it has nothing to do.
export function keepSame<Value>(before: Value | undefined, next: Value): Value {
  return before !== undefined && contentOf(before) === contentOf(next) ? before : next;
}
