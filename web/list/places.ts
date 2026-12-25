export type FormKind = "bot" | "room" | "project" | "task";
export type PageKind = "inbox" | "others" | "board" | "notes" | "usage";
export type Middle = { readonly kind: "conversation" } | { readonly kind: PageKind } | { readonly kind: "form"; readonly form: FormKind; readonly project: number | null };

export const pageNames: Readonly<Record<PageKind, string>> = { inbox: "Inbox", others: "Other terminals", board: "Board", notes: "Notes", usage: "Usage" };
export const ofProject: readonly PageKind[] = ["board", "notes", "usage"];

const formNames: Readonly<Record<FormKind, string>> = { bot: "New bot", room: "New room", project: "New project", task: "New task" };

export const formTitle = (form: FormKind): string => formNames[form];

// What the menu + can create now. A bot and a room need a project.
export function formChoices(hasTeam: boolean, hasProject: boolean): readonly { readonly id: FormKind; readonly text: string }[] {
  const kinds: readonly FormKind[] = [...(hasProject ? (["bot", "room"] as const) : []), ...(hasTeam ? (["project"] as const) : []), "task"];
  return kinds.map((id) => ({ id, text: formNames[id] }));
}
