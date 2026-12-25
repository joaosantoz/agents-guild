export type Known = { readonly screen: string; readonly kind: string; readonly element: string; readonly widths: readonly number[]; readonly themes: readonly ("light" | "dark")[]; readonly reason: string };

const all = [420, 1024, 1440];
const both = ["light", "dark"] as const;

const cardLabel = "the label of a card inside a text is 22 px high";
const oneLineBox = "the box and its label are one line, 22 px high";

// The list only gets shorter: the new look takes these out.
export const known: readonly Known[] = [
  { screen: "Board with an open card", kind: "small button", element: 'input in label.check', widths: all, themes: both, reason: oneLineBox },
  { screen: "Board with an open card", kind: "small button", element: 'input in label.check.wide', widths: all, themes: both, reason: oneLineBox },
  { screen: "Notes", kind: "small button", element: 'input in label.check.wide', widths: all, themes: both, reason: oneLineBox },
  { screen: "Rooms", kind: "small button", element: 'button.mention "WEB-1 · Paint the button · Backlog" in p.text', widths: all, themes: both, reason: cardLabel },
];
