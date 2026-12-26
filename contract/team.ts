import type { ReminderView } from "./reminders.ts";
import type { BotImages } from "./images.ts";
import type { BotModel } from "./model.ts";
import type { ConversationHolder } from "./old-conversations.ts";
import type { BotPermissions } from "./permission.ts";
import type { BotQuestions } from "./question.ts";
import type { QueueView } from "./queue.ts";
import type { RestoreView } from "./restores.ts";

export type BotProblem =
  | { readonly kind: "folderMissing" | "conversationUnreadable" | "conversationMissing" | "notOpened" | "agentNotConfigured" | "notOurTerminal" | "terminalsUnavailable" | "unexpected" }
  | { readonly kind: "agentInFolder" | "nameInUse" | "oldTerminal"; readonly address: string }
  | ({ readonly kind: "conversationOpen" } & ConversationHolder);

// `name` is the one of now, or the last one of a bot that was removed. `reason` is the text of that bot.
export type StoppedBy = { readonly order: number; readonly bot: number; readonly name: string; readonly reason: string; readonly atMilliseconds: number };

// `order` is the one that the page showed in `stoppedBy`.
export type KeepOffRequest = { readonly order: number };

// The newest first. Only a stop has a reason.
export type BotOrdersAnswer = { readonly orders: readonly { readonly id: number; readonly kind: "start" | "stop"; readonly author: { readonly bot: number; readonly name: string }; readonly reason: string | null; readonly atMilliseconds: number }[] };

export type BotState =
  // `stoppedBy` comes only with "stopped by a bot".
  | { readonly kind: "off"; readonly reason: "stopped by a bot" | "terminal closed" | "opened too often" | "not opened after a limit" | "conversation not opened" | "conversation not chosen" | null; readonly stoppedBy?: StoppedBy }
  | { readonly kind: "removing" | "turningOff" | "waiting" | "opening" | "starting" | "notStarted" | "ready" }
  // `question` is one that the agent asks before it begins.
  | { readonly kind: "asking"; readonly question?: "folderTrust" | "login" }
  | { readonly kind: "stuck"; readonly problem: BotProblem };

export type BackgroundWorkView = { readonly kind: "command" | "subagent"; readonly name: string | null; readonly startedAtMilliseconds: number };

// With "whenStopped", the agent doesn't tell its works, and the app knows that there is none when the agent stops.
export type BackgroundView = { readonly kind: "notKnown"; readonly whenStopped?: true } | { readonly kind: "known"; readonly total: number; readonly works: readonly BackgroundWorkView[]; readonly keys: readonly string[] };

// The step of a turn. Never the command, the path or the content.
export type BotDoing = "thinking" | "command" | "reading" | "editing" | "searching" | "web" | "message" | "tool";

// "stop" names this turn, and is there only while the user can stop it.
// "doing" is null when a turn runs and the app doesn't know in which step it is.
export type BotTurn = { readonly kind: "none" | "notKnown" } | { readonly kind: "running"; readonly doing: BotDoing | null; readonly stop?: string };

// The page sends the "stop" that it showed.
export type StopTurnRequest = { readonly turn: string };
// "ended" and "anotherTurn" pressed nothing. "unconfirmed" says that hc didn't answer after the key was asked for.
export type StopTurnAnswer = { readonly kind: "pressed" | "unconfirmed" | "ended" | "anotherTurn" };

// The beginning of the text, in one line of up to 200 characters. "self" is the bot of the conversation.
export type LastMessage = {
  readonly author: { readonly kind: "self" | "user" } | { readonly kind: "bot"; readonly bot: number; readonly name: string };
  readonly atMilliseconds: number;
  readonly text: string;
};

// "entry" is the id of the reply in the conversation.
export type UnseenAnswer = { readonly entry: string; readonly atMilliseconds: number };

// The time of the answer that the page showed, from UnseenAnswer.
export type SeenAnswerRequest = { readonly atMilliseconds: number };

// The class and the color only help the user to recognize a bot. A new one needs only its name here.
export const botClasses = ["mage", "warrior", "hunter", "master", "smith", "bard", "druid", "rogue", "healer", "apprentice"] as const;
export const botColors = ["red", "orange", "yellow", "lime", "green", "teal", "blue", "violet", "pink", "brown", "chalk", "stone"] as const;
export type BotClass = (typeof botClasses)[number];
export type BotColor = (typeof botColors)[number];

// Null when the user didn't choose, or when this version doesn't know the saved name.
export type BotLook = { readonly version: number; readonly class: BotClass | null; readonly color: BotColor | null };

// "version" is the one that the page showed. What is left out stays as it is.
export type BotLookRequest = { readonly version: number; readonly class?: BotClass; readonly color?: BotColor };
export type BotLookAnswer = { readonly version: number };

// How the bot learned the command "guild" when its terminal opened. "given": the app gave it this text, beside its instructions and without a message of the user.
// "inInstructions": its AGENTS.md has the command. "ownOption": the command of the configuration already gives a text to the agent, so the app added none and the bot may not know the command. Its text is the one that the user can give to the bot.
export type BotCommand = { readonly kind: "given" | "ownOption"; readonly text: string } | { readonly kind: "inInstructions" };

// "before" is the description that the undo brings back. The name is the one of now, or the last one of a removed bot.
export type BotDescriptionChange = { readonly id: number; readonly author: { readonly bot: number; readonly name: string }; readonly before: string; readonly atMilliseconds: number };

// "before" is what the undo brings back, both at once. The undo sends the version of the look.
export type BotLookChange = Omit<BotDescriptionChange, "before"> & { readonly before: Omit<BotLook, "version"> };

// Who leads the bot, only to organize the team: it gives no permission. "bot" is null when it answers to the user. "removed" is the name of the lead that it lost by a removal, until somebody chooses again.
export type BotLead = { readonly version: number; readonly bot: number | null; readonly removed: string | null };
// "version" is the one that the page showed. An old one is refused with "lead_changed", and a circle with "lead_circle".
export type BotLeadRequest = { readonly version: number; readonly lead: number | null };
export type BotLeadAnswer = { readonly version: number };
// "before" is the bot that the undo brings back as the lead, or null for none. The undo sends the version of the lead.
export type BotLeadChange = Omit<BotDescriptionChange, "before"> & { readonly before: number | null };

// Without a version, the text replaces any other. With an old one, it is refused with "description_changed".
export type DescribeBotRequest = { readonly description: string; readonly version?: number };
export type UndoChangeRequest = { readonly version: number };

// What waits for a bot, for the question that archives it. The cards and the messages of the user stay with it, and the rest ends.
// `key` is the whole key of the card. A card with an open run has it cancelled.
export type BotWaitingAnswer = {
  readonly cards: readonly { readonly key: string; readonly title: string; readonly hasOpenRun: boolean }[];
  readonly messagesOfUser: number;
  readonly otherMessages: number;
  readonly questions: number;
  readonly reminders: number;
};
// What there was at that moment. Null when the bot was already archived, as after a second click.
export type ArchiveAnswer = { readonly ended: BotWaitingAnswer | null };
// The bot stays off, and these messages go when the user turns it on.
export type BringBackAnswer = { readonly messagesOfUser: number };

export type BotView = {
  readonly id: number;
  readonly project: number;
  readonly name: string;
  readonly agent: string;
  readonly folder: string;
  readonly description: string;
  readonly descriptionVersion: number;
  // The newest change that a bot made and the user can undo. A text of the user, or the undo, ends it.
  readonly descriptionChange: BotDescriptionChange | null;
  readonly look: BotLook;
  // The newest change that a bot made and the user can undo. A choice of the user, or the undo, ends it.
  readonly lookChange: BotLookChange | null;
  readonly lead: BotLead;
  // Only in an archived bot, which is off and can't be turned on, written to or given a card.
  readonly archivedAtMilliseconds?: number;
  // The newest change that a bot made and the user can undo. A choice of the user, the undo, or the removal of a lead that it has ends it.
  readonly leadChange: BotLeadChange | null;
  // Only of a pinned bot. The first one that was pinned has the lowest, and a project has up to 3.
  readonly pinnedAtMilliseconds?: number;
  // Absent for an agent that takes no message during its turn, and in an older server.
  readonly duringWork?: DuringWorkView;
  readonly state: BotState;
  readonly address: string | null;
  // The user can still choose the conversation of the bot, on or off. False when a message begins to go to it.
  readonly canChooseConversation: boolean;
  readonly background: BackgroundView;
  // The reminders that the bot set for itself and that wait, the next one first. Absent when there is none.
  readonly reminders?: readonly ReminderView[];
  readonly turn: BotTurn;
  readonly lastMessage: LastMessage | null;
  readonly unseenAnswer: UnseenAnswer | null;
  readonly model: BotModel;
  readonly permissions: BotPermissions;
  readonly questions: BotQuestions;
  readonly images: BotImages;
  readonly files: BotImages;
  // Null when no terminal is open, or when it opened before the app gave this.
  readonly command: BotCommand | null;
  readonly oldTerminal: OldTerminalView | null;
};

// `isClosed` says that nobody knows if one message sent this way arrived, so the next ones wait until the bot is turned on again.
export type DuringWorkView = { readonly isClosed: boolean };

// The body of POST /api/team/projects/ID/sends-during-work.
export type SendsDuringWorkRequest = { readonly isOn: boolean };

export type OldTerminalView = LeftOverTerminal & { readonly restoredAtMilliseconds: number };

export type LeftOverTerminal = { readonly address: string; readonly createdAtMilliseconds: number };

// A category only groups the bots of the list. A bot has one of its project, or none, and "bots" has the ones that aren't removed.
export type CategoryView = { readonly id: number; readonly name: string; readonly bots: readonly number[] };

// The categories in their order. "version" is one for the whole project: each request sends the one that the page showed, and each answer has the next one.
export type ProjectCategoriesView = { readonly project: number; readonly version: number; readonly categories: readonly CategoryView[] };
// The newest change of a bot that the user can undo, for the category of each bot ("moved") and for the categories of each project. The undo sends the version of the categories.
export type CategoryChangeView = { readonly id: number; readonly project: number; readonly author: BotDescriptionChange["author"]; readonly atMilliseconds: number } & (
  | { readonly kind: "moved"; readonly bot: number; readonly before: string | null }
  | { readonly kind: "created"; readonly name: string }
  | { readonly kind: "renamed"; readonly name: string; readonly before: string }
  | { readonly kind: "ordered"; readonly before: readonly string[] }
);
export type NameCategoryRequest = { readonly version: number; readonly name: string };
export type OrderCategoriesRequest = { readonly version: number; readonly order: readonly number[] };
export type RemoveCategoryRequest = { readonly version: number };
export type ChooseCategoryRequest = { readonly version: number; readonly category: number | null };
export type CategoriesAnswer = { readonly version: number };
export type NewCategoryAnswer = CategoriesAnswer & { readonly id: number };

// The daily copy failed, and no copy of today was made since then. The server tries again every 30 minutes.
// "lastGoodDay" is the day of the newest copy of this team that opens and passes the check, as 2026-01-31. Null when none is known.
export type FailedCopy = { readonly reason: string; readonly lastGoodDay: string | null };

export type TeamView = {
  readonly kind: "ready";
  readonly id: string;
  // `sendsDuringWork`: a message of the user to a bot that works goes at once. Absent in an older server.
  readonly projects: readonly { readonly id: number; readonly name: string; readonly cardPrefix: string; readonly sendsDuringWork?: boolean }[];
  readonly agents: readonly string[];
  readonly categories: readonly ProjectCategoriesView[];
  readonly categoryChanges: readonly CategoryChangeView[];
  readonly bots: readonly BotView[];
  readonly leftOver: readonly LeftOverTerminal[];
  readonly queue: QueueView;
  readonly restores: readonly RestoreView[];
  readonly failedCopy: FailedCopy | null;
  // The app can't confirm which bot calls the command, so it takes no command.
  readonly isGuildClosed: boolean;
};

export type TeamState = TeamView | { readonly kind: "unavailable" } | null;

export type NewProjectRequest = { readonly name: string; readonly cardPrefix: string };

export type NewBotRequest = {
  readonly project: number;
  readonly name: string;
  readonly agent: string;
  readonly folder: string;
  readonly description: string;
  readonly reusesFolder: boolean;
  readonly class?: BotClass;
  readonly color?: BotColor;
};

export type CreatedAnswer = { readonly id: number };

export type NewBotAnswer = CreatedAnswer & { readonly instructions: "written" | "kept" | "failed" };

export type RemovalAnswer = { readonly isRemoved: boolean };
