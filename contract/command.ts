import type { BoardAction, BoardAnswer } from "./board.ts";
import type { NoteAction, NoteAnswer } from "./notes.ts";
import type { ReminderAction, ReminderAnswer } from "./reminders.ts";
import type { RoomAction, RoomAnswer } from "./room-command.ts";
import type { UsageAction, UsageAnswer } from "./usage.ts";

export const commandPath = "/command";

export type CommandResultKind = "done" | "not finished" | "waiting" | "needs user";

export type ResultAction = { readonly kind: "giveResult"; readonly card: string; readonly run: number; readonly result: CommandResultKind; readonly text: string; readonly worktree: string | null; readonly waitsFor: string | null };

// The bot says that the user answered the question of this run in the conversation.
export type AnsweredAction = { readonly kind: "closeQuestion"; readonly card: string; readonly run: number };

export type StartAction = { readonly kind: "startCard"; readonly card: string; readonly version: number; readonly check: number | null };

export type StartBotAction = { readonly kind: "startBot"; readonly bot: string };

export type StopAction = { readonly kind: "stopBot"; readonly bot: string; readonly reason: string };

export type ModelAction =
  | { readonly kind: "showModels"; readonly bot: string }
  | { readonly kind: "changeModel"; readonly bot: string; readonly model: string; readonly effort: string; readonly reason: string; readonly replacesUser: boolean };

export type TeamAction = { readonly kind: "showTeam" } | { readonly kind: "describeBot"; readonly bot: string; readonly version: number; readonly description: string } | { readonly kind: "changeCategories"; readonly version: number; readonly change: CategoryChangeAction } | { readonly kind: "chooseLook"; readonly bot: string; readonly version: number; readonly class?: string; readonly color?: string } | { readonly kind: "chooseLead"; readonly bot: string; readonly version: number; readonly lead: string | null };

export type CategoryChangeAction =
  | { readonly kind: "move"; readonly bot: string; readonly category: string | null }
  | { readonly kind: "create"; readonly name: string }
  | { readonly kind: "rename"; readonly category: string; readonly name: string }
  | { readonly kind: "order"; readonly categories: readonly string[] };

export type CommandAction =
  | { readonly kind: "bots" }
  | { readonly kind: "message"; readonly to: readonly string[]; readonly text: string }
  | { readonly kind: "list" }
  | { readonly kind: "listOfUser"; readonly room: string | null }
  | { readonly kind: "cancel"; readonly message: number }
  | BoardAction
  | ResultAction
  | AnsweredAction
  | StartAction
  | StartBotAction
  | StopAction
  | ModelAction
  | TeamAction
  | NoteAction
  | ReminderAction
  | RoomAction
  | UsageAction;

export type CommandRequest = {
  readonly action: CommandAction;
};

export type CommandBot = {
  readonly name: string;
  readonly agent: string;
  readonly description: string;
  readonly isOn: boolean;
  // Why it is off, or what it waits for.
  readonly note?: string;
};

export type CommandDelivery = {
  readonly bot: string;
  readonly state: string;
  readonly reason: string | null;
};

export type CommandMessage = {
  readonly id: number;
  readonly text: string;
  readonly createdAtMilliseconds: number;
  readonly deliveries: readonly CommandDelivery[];
};

export type CommandAnswer =
  | { readonly kind: "bots"; readonly bots: readonly CommandBot[] }
  | { readonly kind: "saved"; readonly message: number; readonly deliveries: readonly CommandDelivery[] }
  | { readonly kind: "messages"; readonly messages: readonly CommandMessage[] }
  | { readonly kind: "messagesOfUser"; readonly messages: readonly { readonly id: number; readonly text: string; readonly createdAtMilliseconds: number; readonly isInThread: boolean }[] }
  | { readonly kind: "cancelled"; readonly bots: readonly string[] }
  // `now` is what the server saw of the bot up to 20 s after it opened.
  | { readonly kind: "botStarted"; readonly bot: string; readonly now: "ready" | "waitsForUser" | "opening" | "off" | "notOpened" }
  // `isClosed` is false when the bot is off and its terminal didn't close yet.
  | { readonly kind: "botStopped"; readonly bot: string; readonly isClosed: boolean }
  | { readonly kind: "models"; readonly text: string }
  // Saved, and done later by the server. `isOn` is false when it waits for the start of the bot.
  | { readonly kind: "modelAsked"; readonly bot: string; readonly model: string; readonly effort: string; readonly isOn: boolean }
  | { readonly kind: "team"; readonly classes: readonly string[]; readonly colors: readonly string[]; readonly categories: readonly string[]; readonly categoriesVersion: number; readonly bots: readonly { readonly name: string; readonly category: string | null; readonly description: string; readonly version: number; readonly look: { readonly version: number; readonly class: string | null; readonly color: string | null }; readonly lead: { readonly version: number; readonly name: string | null }; readonly isCaller: boolean }[] }
  | { readonly kind: "leadChosen"; readonly bot: string; readonly version: number }
  | { readonly kind: "lookChosen"; readonly bot: string; readonly version: number }
  | { readonly kind: "categoriesChanged"; readonly version: number }
  | { readonly kind: "botDescribed"; readonly bot: string; readonly version: number }
  | ReminderAnswer
  | { readonly kind: "refused"; readonly reason: string }
  | { readonly kind: "cardStarted"; readonly key: string; readonly bot: string; readonly version: number; readonly waits: boolean }
  | { readonly kind: "resultSaved"; readonly receipt: string }
  | { readonly kind: "questionClosed"; readonly card: string }
  | BoardAnswer
  | NoteAnswer
  | RoomAnswer
  | UsageAnswer;
