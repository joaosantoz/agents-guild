type Field = {
  readonly selectionStart: number | null;
  readonly selectionEnd: number | null;
  readonly selectionDirection: "forward" | "backward" | "none" | null;
  readonly setSelectionRange: (start: number, end: number, direction: "forward" | "backward" | "none") => void;
};

const isField = (element: object | null): element is Field => element !== null && "setSelectionRange" in element;

// Chromium gives the focus back when a dialog closes, but often puts the caret at the start of the field.
export function keptCaret(focused: () => object | null): () => void {
  const field = focused();
  if (!isField(field)) return () => undefined;
  const { selectionStart, selectionEnd, selectionDirection } = field;
  if (selectionStart === null || selectionEnd === null) return () => undefined;
  return () => {
    if (focused() === field) field.setSelectionRange(selectionStart, selectionEnd, selectionDirection ?? "none");
  };
}
