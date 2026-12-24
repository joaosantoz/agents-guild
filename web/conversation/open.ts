import type { Target } from "./target.ts";

export type SavedText = { readonly text: string; readonly note: string };
export type OpenConversation = { readonly opening: number; readonly bot: number; readonly target: Target | null; readonly saved: SavedText | null };
export type OpenConversations = ReadonlyMap<number, OpenConversation>;

// The opening stays the same while the conversation of the project is open, and a closed one begins again.
export function withOpen(open: OpenConversations, project: number, next: OpenConversation): OpenConversations {
  return new Map([...open, [project, { ...next, opening: open.get(project)?.opening ?? next.opening }]]);
}

export const withoutOpen = (open: OpenConversations, project: number): OpenConversations => new Map([...open].filter(([id]) => id !== project));
