export type Unsaved<Seen> = { readonly text: string; readonly at: number; readonly seen: Seen };

// `seen` is what was saved when the user wrote, so the window can say that it changed meanwhile.
export function createUnsaved<Seen>(now: () => number = Date.now) {
  const texts = new Map<string, Unsaved<Seen>>();
  return {
    read: (place: string): Unsaved<Seen> | null => texts.get(place) ?? null,
    write(place: string, text: string, saved: string, seen: Seen): void {
      if (text.trim() === saved.trim()) texts.delete(place);
      else texts.set(place, { text, at: now(), seen });
    },
    forget: (place: string): void => void texts.delete(place),
    // What was written while the text before it was being saved stays.
    saved(place: string, text: string): void {
      if (texts.get(place)?.text === text) texts.delete(place);
    },
    clear: (): void => texts.clear(),
  };
}
