type Pressed = {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly isComposing: boolean;
  readonly keyCode: number;
  readonly defaultPrevented: boolean;
};

// Safari ends the composition before the key arrives, and then only the old number of the key says it.
const composing = 229;

export function sendsWith(event: Pressed, isTouch: boolean): boolean {
  if (event.key !== "Enter" || event.defaultPrevented || event.isComposing || event.keyCode === composing) return false;
  if (event.metaKey || event.ctrlKey) return true;
  return !event.shiftKey && !event.altKey && !isTouch;
}

export const isTouch = (page: { matchMedia: (query: string) => { readonly matches: boolean } }): boolean => page.matchMedia("(hover: none) and (pointer: coarse)").matches;

export const sendTitle = (onTouch: boolean): string => (onTouch ? "Send" : "Send with Enter. Shift+Enter makes a new line.");
