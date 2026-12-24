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

export type CopyProblem =
  | { readonly kind: "fewerRows"; readonly file: string; readonly table: string }
  | { readonly kind: "dateAfterToday"; readonly file: string }
  | { readonly kind: "unreadable"; readonly file: string };

export type DailyCopy = { readonly kind: "alreadyMade" } | { readonly kind: "made"; readonly keptOldCopiesBecause: CopyProblem | null };

export interface Store {
  projects(): readonly Project[];
  createProject(project: NewProject): { readonly kind: "created"; readonly id: number } | { readonly kind: "nameTaken" | "cardPrefixTaken" };
  bots(project: number): readonly Bot[];
  createBot(
    bot: NewBot,
    nowMilliseconds: number,
  ): { readonly kind: "created"; readonly id: number } | { readonly kind: "projectNotFound" | "nameTaken" | "descriptionTooLong" | "folderNotFound" | "folderOfTeam" | "folderTaken" | "folderOverlapsBot" | "folderOfRemovedBot" };
  renameBot(id: number, name: string): "renamed" | "nameTaken" | "notFound";
  describeBot(id: number, description: string): "described" | "descriptionTooLong" | "notFound";
  removeBot(id: number, nowMilliseconds: number): "removed" | "sending" | "notFound";
  copyDaily(day: string): Promise<DailyCopy>;
}
