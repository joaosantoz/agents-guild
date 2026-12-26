import type { ArchiveStore } from "./archives.ts";
import type { CategoryStore } from "./categories.ts";
import type { Lead, LeadStore } from "./leads.ts";
import type { TeamChangeStore } from "./team-changes.ts";

export type Project = {
  readonly id: number;
  readonly name: string;
  readonly cardPrefix: string;
  // A message of the user to a bot that works goes at once.
  readonly sendsDuringWork: boolean;
};

// Names that only the page understands, so an unknown one stays saved.
export type SavedLook = { readonly version: number; readonly class: string | null; readonly color: string | null };
export type ChosenLook = { readonly class?: string; readonly color?: string };

export type Bot = {
  readonly id: number;
  readonly project: number;
  readonly name: string;
  readonly agent: string;
  readonly folder: string;
  readonly description: string;
  readonly descriptionVersion: number;
  readonly look: SavedLook;
  readonly lead: Lead;
  // Null when the user didn't pin it. The first one that was pinned has the lowest.
  readonly pinnedAtMilliseconds: number | null;
  readonly isOn: boolean;
  // An archived bot is always off.
  readonly archivedAtMilliseconds: number | null;
  readonly createdAtMilliseconds: number;
};

export type NewProject = Omit<Project, "id" | "sendsDuringWork">;

export type NewBot = {
  readonly project: number;
  readonly name: string;
  readonly agent: string;
  readonly folder: string;
  readonly description: string;
  readonly reusesFolder: boolean;
} & ChosenLook;

export const longestDescription = 300;

export const mostPinned = 3;

export type Pinned = "pinned" | "tooManyPinned" | "beingRemoved" | "botArchived" | "notFound";

export type NewMessage = {
  readonly session: number;
  readonly to: readonly string[];
  readonly text: string;
};

export type BotMessage = {
  readonly id: number;
  readonly text: string;
  readonly createdAtMilliseconds: number;
  readonly deliveries: readonly { readonly bot: string; readonly state: string; readonly reason: string | null }[];
};

export type SavedMessage =
  | { readonly kind: "saved"; readonly message: number; readonly deliveries: BotMessage["deliveries"] }
  | { readonly kind: "botNotFound"; readonly name: string }
  | { readonly kind: "botArchived"; readonly name: string }
  | { readonly kind: "sessionEnded" }
  | { readonly kind: "itself" };

export type CopyProblem =
  | { readonly kind: "fewerRows"; readonly file: string; readonly table: string }
  | { readonly kind: "dateAfterToday"; readonly file: string }
  | { readonly kind: "unreadable"; readonly file: string }
  // Only this copy stays, because the files of the bots of its day couldn't be deleted.
  | { readonly kind: "filesNotDeleted"; readonly file: string };

export type DailyCopy = { readonly kind: "alreadyMade" } | { readonly kind: "made"; readonly keptOldCopiesBecause: CopyProblem | null };

export interface Store extends CategoryStore, TeamChangeStore, LeadStore, ArchiveStore {
  projects(): readonly Project[];
  createProject(project: NewProject): { readonly kind: "created"; readonly id: number } | { readonly kind: "nameTaken" | "cardPrefixTaken" };
  setSendsDuringWork(project: number, isOn: boolean): "changed" | "notFound";
  bots(project: number): readonly Bot[];
  botsBeside(session: number): readonly Bot[];
  createBot(
    bot: NewBot,
    nowMilliseconds: number,
  ): { readonly kind: "created"; readonly id: number } | { readonly kind: "projectNotFound" | "invalidName" | "nameOfUser" | "nameTaken" | "descriptionTooLong" | "folderNotFound" | "folderOfTeam" | "folderTaken" | "folderOverlapsBot" | "folderOfRemovedBot" };
  renameBot(id: number, name: string): "renamed" | "invalidName" | "nameOfUser" | "nameTaken" | "notFound";
  chooseLook(id: number, version: number, look: ChosenLook): { readonly kind: "chosen"; readonly version: number } | { readonly kind: "lookChanged" | "notFound" };
  pinBot(id: number, nowMilliseconds: number): Pinned;
  unpinBot(id: number): "unpinned" | "notFound";
  removedBots(project: number): readonly Pick<Bot, "name" | "folder">[];
  // Also of a removed bot, because its messages stay in the rooms.
  folderOf(bot: number): string | null;
  // The other bots of its project, the removed ones last.
  foldersBeside(bot: number): readonly { readonly bot: number; readonly folder: string; readonly isRemoved: boolean }[];
  removeBot(id: number, nowMilliseconds: number): "removed" | "sending" | "notFound";
  saveMessage(message: NewMessage, nowMilliseconds: number): SavedMessage;
  messagesOf(session: number, limit: number): readonly BotMessage[];
  cancelMessage(session: number, message: number, nowMilliseconds: number): { readonly kind: "cancelled"; readonly bots: readonly string[] } | { readonly kind: "notFound" };
  copyDaily(day: string): Promise<DailyCopy>;
  // The day of the newest daily copy of this team that can be put back. It reads the files.
  lastGoodCopy(today: string): Promise<string | null>;
}
