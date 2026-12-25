import { shallowRef } from "vue";
import { type OpenConversations, type SavedText, withOpen, withoutOpen } from "./open.ts";
import type { Target } from "./target.ts";

export const openConversations = shallowRef<OpenConversations>(new Map());
let openings = 0;

export function showConversationOf({ id, project }: { readonly id: number; readonly project: number }, target: Target | null = null, saved: SavedText | null = null): void {
  openings += 1;
  openConversations.value = withOpen(openConversations.value, project, { opening: openings, bot: id, target, saved });
}

export function closeConversation(project: number): void {
  openConversations.value = withoutOpen(openConversations.value, project);
}
