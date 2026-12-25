import { shallowRef } from "vue";
import { lastChoice } from "../last-choice.ts";
import type { SavedText } from "./open.ts";
import type { Target } from "./target.ts";
import { type Opened, openedAgain } from "./open.ts";

// The conversation of the page, of a bot or of a room. A page in the middle, such as the board, covers it and doesn't close it.
export const opened = shallowRef<Opened | null>(null);

export type Showing = { readonly target?: Target | null; readonly saved?: SavedText | null; readonly isToWrite?: boolean; readonly isToTerminal?: boolean; readonly isToAnswer?: boolean };

export function showConversationOf(bot: number, { target = null, saved = null, isToWrite = false, isToTerminal = false, isToAnswer = false }: Showing = {}): void {
  lastChoice.choose();
  opened.value = openedAgain(opened.value, { kind: "bot", id: bot, target, saved, isToWrite, isToTerminal, isToAnswer });
}

export function showRoom(room: number, message: number | null = null, isToWrite = false): void {
  lastChoice.choose();
  opened.value = openedAgain(opened.value, { kind: "room", id: room, message, isToWrite });
}
