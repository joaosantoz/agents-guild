const millisecondsBetweenChanges = 1000;

type Shown = { readonly text: string; readonly atMilliseconds: number };

// The step of a turn can change many times in a second. What is shown changes at most once in that time, and the last step always arrives.
export function steady(shown: ReadonlyMap<number, Shown>, next: ReadonlyMap<number, string>, now: number): { readonly shown: ReadonlyMap<number, Shown>; readonly isPending: boolean } {
  let isPending = false;
  const settled = [...next].map(([id, text]) => {
    const before = shown.get(id);
    if (before?.text === text) return [id, before] as const;
    if (before && now - before.atMilliseconds < millisecondsBetweenChanges) {
      isPending = true;
      return [id, before] as const;
    }
    return [id, { text, atMilliseconds: now }] as const;
  });
  return { shown: new Map(settled), isPending };
}
