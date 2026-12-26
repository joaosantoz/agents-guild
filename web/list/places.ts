export type FormKind = "bot" | "room" | "project" | "setup" | "task";
export type PageKind = "inbox" | "others" | "rooms" | "board" | "team" | "notes" | "usage";
export type Middle = { readonly kind: "conversation" } | { readonly kind: PageKind } | { readonly kind: "form"; readonly form: FormKind; readonly project: number | null };

export const pageNames: Readonly<Record<PageKind, string>> = { inbox: "Inbox", others: "Other terminals", rooms: "Rooms", board: "Board", team: "Team", notes: "Notes", usage: "Usage" };
// The buttons of the bar below the list. The rooms have a row in the list.
export const inBar = ["board", "team", "notes", "usage"] as const satisfies readonly PageKind[];
export const ofProject: readonly PageKind[] = ["rooms", ...inBar];

const formNames: Readonly<Record<FormKind, string>> = { bot: "New bot", room: "New room", project: "New project", setup: "Team from a file", task: "New task" };

export const formTitle = (form: FormKind): string => formNames[form];

// What the menu + can create now. A bot, a room and a category need a project. A category has a dialog, the file of a team has a page, and the others have a form.
export function formChoices(hasTeam: boolean, hasProject: boolean): readonly { readonly id: FormKind | "category"; readonly text: string }[] {
  const kinds: readonly (FormKind | "category")[] = [...(hasProject ? (["bot", "room", "category"] as const) : []), ...(hasTeam ? (["project", "setup"] as const) : []), "task"];
  return kinds.map((id) => ({ id, text: id === "category" ? "New category" : formNames[id] }));
}
