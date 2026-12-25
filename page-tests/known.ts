export type Known = { readonly screen: string; readonly kind: string; readonly element: string; readonly widths: readonly number[]; readonly themes: readonly ("light" | "dark")[]; readonly reason: string };

const all = [420, 1024, 1440];
const both = ["light", "dark"] as const;

const closedGroup = "the line that opens a closed group is 22 px high";
const textButton = "a button that looks like a link is 22 px high";
const cardLabel = "the label of a card inside a text is 22 px high";
const oneLineBox = "the box and its label are one line, 22 px high";

// The list only gets shorter: the new look takes these out.
export const known: readonly Known[] = [
  { screen: "Team", kind: "small button", element: 'summary "Agents on this computer1" in details', widths: all, themes: both, reason: closedGroup },
  { screen: "Conversation", kind: "small button", element: 'summary "Agents on this computer1" in details', widths: all, themes: both, reason: closedGroup },
  { screen: "Board with an open card", kind: "small button", element: 'summary "Agents on this computer1" in details', widths: all, themes: both, reason: closedGroup },
  { screen: "Notes", kind: "small button", element: 'summary "Agents on this computer1" in details', widths: all, themes: both, reason: closedGroup },
  { screen: "Inbox", kind: "small button", element: 'summary "Agents on this computer1" in details', widths: all, themes: both, reason: closedGroup },
  { screen: "Usage", kind: "small button", element: 'summary "Agents on this computer1" in details', widths: all, themes: both, reason: closedGroup },
  { screen: "Conversation", kind: "small button", element: 'button.link "Reply to You" in article.entry', widths: all, themes: both, reason: textButton },
  { screen: "Rooms", kind: "small button", element: 'button.link "Reply to You" in article.entry', widths: all, themes: both, reason: textButton },
  { screen: "Rooms", kind: "small button", element: 'summary "1 bot" in details', widths: all, themes: both, reason: closedGroup },
  { screen: "Board with an open card", kind: "small button", element: 'input in label.check', widths: all, themes: both, reason: oneLineBox },
  { screen: "Board with an open card", kind: "small button", element: 'input in label.check.wide', widths: all, themes: both, reason: oneLineBox },
  { screen: "Notes", kind: "small button", element: 'input in label.check.wide', widths: all, themes: both, reason: oneLineBox },
  { screen: "Rooms", kind: "small button", element: 'button.mention "WEB-1 · Paint the button · Backlog" in p.text', widths: all, themes: both, reason: cardLabel },
];
