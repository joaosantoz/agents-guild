export type Pressed = {
  readonly key: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly repeat: boolean;
  readonly isComposing: boolean;
};

export const isApple = ({ platform }: { readonly platform: string }): boolean => /^(?:Mac|iP)/.test(platform);

export function opensSearch({ key, metaKey, ctrlKey, altKey, shiftKey, repeat, isComposing }: Pressed, place: { readonly isApple: boolean; readonly isInTerminal: boolean }): boolean {
  if (key.toLowerCase() !== "k" || altKey || shiftKey || repeat || isComposing) return false;
  return place.isApple ? metaKey && !ctrlKey : ctrlKey && !metaKey && !place.isInTerminal;
}

export const shortcutName = (apple: boolean): string => (apple ? "⌘K" : "Ctrl+K");

export const shortcutText = (apple: boolean): string =>
  apple ? "⌘K opens the search, also from a terminal, which never receives ⌘K." : "Ctrl+K opens the search, except in a terminal, where it goes to the program. Use the button there.";
