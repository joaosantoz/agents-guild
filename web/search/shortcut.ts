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

type Place = { readonly isApple: boolean; readonly isInTerminal: boolean };

const isPressedWith = (letter: string, { key, metaKey, ctrlKey, altKey, shiftKey, repeat, isComposing }: Pressed, place: Place): boolean => {
  if (key.toLowerCase() !== letter || altKey || shiftKey || repeat || isComposing) return false;
  return place.isApple ? metaKey && !ctrlKey : ctrlKey && !metaKey && !place.isInTerminal;
};

export const opensSearch = (pressed: Pressed, place: Place): boolean => isPressedWith("k", pressed, place);
export const opensSettings = (pressed: Pressed, place: Place): boolean => isPressedWith(",", pressed, place);

export const shortcutName = (apple: boolean): string => (apple ? "⌘K" : "Ctrl+K");

export const shortcutText = (apple: boolean): string =>
  apple ? "⌘K opens the search, also from a terminal, which never receives ⌘K." : "Ctrl+K opens the search, except in a terminal, where it goes to the program. Use the button there.";
