export type FormKind = "bot" | "room" | "project" | "setup" | "task";
export type PageKind = "inbox" | "others" | "board" | "notes" | "usage";
export type Middle = { readonly kind: "conversation" } | { readonly kind: PageKind } | { readonly kind: "form"; readonly form: FormKind; readonly project: number | null };

export const pageNames: Readonly<Record<PageKind, string>> = { inbox: "Inbox", others: "Other terminals", board: "Board", notes: "Notes", usage: "Usage" };
export const ofProject: readonly PageKind[] = ["board", "notes", "usage"];

const formNames: Readonly<Record<FormKind, string>> = { bot: "New bot", room: "New room", project: "New project", setup: "Team from a file", task: "New task" };

export const formTitle = (form: FormKind): string => formNames[form];

// What the menu + can create now. A bot, a room and a category need a project. A category has a dialog, the file of a team has a page, and the others have a form.
export function formChoices(hasTeam: boolean, hasProject: boolean): readonly { readonly id: FormKind | "category"; readonly text: string }[] {
  const kinds: readonly (FormKind | "category")[] = [...(hasProject ? (["bot", "room", "category"] as const) : []), ...(hasTeam ? (["project", "setup"] as const) : []), "task"];
  return kinds.map((id) => ({ id, text: id === "category" ? "New category" : formNames[id] }));
}
