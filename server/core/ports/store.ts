export type Project = {
  readonly id: number;
  readonly name: string;
  readonly cardPrefix: string;
};

export type Bot = {
  readonly id: number;
  readonly project: number;
  readonly name: string;
  readonly agent: string;
  readonly folder: string;
  readonly description: string;
  readonly isOn: boolean;
  readonly createdAtMilliseconds: number;
};

export type NewProject = Omit<Project, "id">;

export type NewBot = {
  readonly project: number;
  readonly name: string;
  readonly agent: string;
  readonly folder: string;
  readonly description: string;
  readonly reusesFolder: boolean;
};

export const longestDescription = 300;

export type OpenSession = {
  readonly id: number;
  readonly address: string;
  readonly terminalCreatedAtMilliseconds: number;
};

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
  | { readonly kind: "sessionEnded" }
  | { readonly kind: "itself" };

export type CopyProblem =
  | { readonly kind: "fewerRows"; readonly file: string; readonly table: string }
  | { readonly kind: "dateAfterToday"; readonly file: string }
  | { readonly kind: "unreadable"; readonly file: string };

export type DailyCopy = { readonly kind: "alreadyMade" } | { readonly kind: "made"; readonly keptOldCopiesBecause: CopyProblem | null };

export interface Store {
  projects(): readonly Project[];
  createProject(project: NewProject): { readonly kind: "created"; readonly id: number } | { readonly kind: "nameTaken" | "cardPrefixTaken" };
  bots(project: number): readonly Bot[];
  botsBeside(session: number): readonly Bot[];
  createBot(
    bot: NewBot,
    nowMilliseconds: number,
  ): { readonly kind: "created"; readonly id: number } | { readonly kind: "projectNotFound" | "invalidName" | "nameTaken" | "descriptionTooLong" | "folderNotFound" | "folderTaken" | "folderOfRemovedBot" };
  renameBot(id: number, name: string): "renamed" | "invalidName" | "nameTaken" | "notFound";
  describeBot(id: number, description: string): "described" | "descriptionTooLong" | "notFound";
  removeBot(id: number, nowMilliseconds: number): "removed" | "sending" | "notFound";
  openSessions(): readonly OpenSession[];
  saveMessage(message: NewMessage, nowMilliseconds: number): SavedMessage;
  messagesOf(session: number, limit: number): readonly BotMessage[];
  cancelMessage(session: number, message: number, nowMilliseconds: number): { readonly kind: "cancelled"; readonly bots: readonly string[] } | { readonly kind: "notFound" };
  copyDaily(day: string): Promise<DailyCopy>;
}
