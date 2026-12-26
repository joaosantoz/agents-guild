// With `writtenNotTold`, some answers didn't tell what they wrote to the cache. That part is in the input.
export type UsageTokens = { readonly input: number; readonly cacheWritten: number; readonly cacheRead: number; readonly output: number; readonly writtenNotTold?: true };

export type UsageAnswer = { readonly id: string; readonly atMilliseconds: number; readonly model: string; readonly tokens: UsageTokens };

// A file of a subagent has the file of its conversation in "of", and belongs to the same bot.
export type UsageFile = { readonly path: string; readonly size: number; readonly of?: string };

export type UsageStep = {
  readonly answers: readonly UsageAnswer[];
  readonly position: string;
  readonly bytes: number;
  readonly next: "more" | "end" | "unknownFormat";
};

export interface UsageFiles {
  // The files of the folder, and the known ones that are in the place of an older folder.
  list(folder: string, known: readonly string[]): Promise<readonly UsageFile[]>;
  isOf(folder: string, path: string): Promise<boolean>;
  isRead(file: UsageFile, position: string | null): boolean;
  // Null means that the file is gone, because the agent deletes its old ones.
  read(path: string, position: string | null): Promise<UsageStep | null>;
}

export type LimitName = { readonly kind: "session" | "week" | "other" } | { readonly kind: "weekOfModel"; readonly model: string };

export type AccountLimit = { readonly limit: LimitName; readonly usedPercent: number | null; readonly resetsAtMilliseconds: number | null };

export type SavedLimits = { readonly readAtMilliseconds: number; readonly limits: readonly AccountLimit[] };

export type LimitsReading = ({ readonly kind: "saved" } & SavedLimits) | { readonly kind: "nothingSaved" | "unreadable" };

export type ReadLimits = () => Promise<LimitsReading>;

// Without `readLimits`, the agent doesn't tell its limits. With `hasUntoldRequests`, it makes requests that no file has.
export type UsageSource = { readonly files: UsageFiles; readonly readLimits?: ReadLimits; readonly hasUntoldRequests?: true };

export type UsedBot = {
  readonly id: number;
  readonly project: number;
  readonly name: string;
  readonly agent: string;
  readonly folder: string;
  readonly removedAtMilliseconds: number | null;
  readonly readAtMilliseconds: number | null;
};

export type KnownFile = { readonly bot: number; readonly position: string | null };

export type DatedAnswer = Omit<UsageAnswer, "atMilliseconds"> & { readonly day: string; readonly quarterMilliseconds: number };

export type UsageSum = { readonly bot: number; readonly model: string; readonly tokens: UsageTokens };

export interface UsageStore {
  bots(): readonly UsedBot[];
  hasProject(project: number): boolean;
  file(path: string): KnownFile | null;
  filesOf(bot: number): readonly string[];
  save(path: string, bot: number, position: string | null, answers: readonly DatedAnswer[]): void;
  saveReadings(readings: ReadonlyMap<number, number>): void;
  firstDay(project: number): string | null;
  // The days from the first one, and before the other when there is one.
  sums(project: number, firstDay: string, beforeDay?: string): readonly UsageSum[];
  // The quarters of an hour that begin in the period.
  sumsBetween(project: number, fromMilliseconds: number, toMilliseconds: number): readonly UsageSum[];
  // Before it, only the days are known. Null when every answer has its quarter.
  quartersSince(): number | null;
  // Null when the session ended.
  projectOf(session: number): number | null;
  limits(agent: string): SavedLimits | null;
  saveLimits(agent: string, saved: SavedLimits | null): void;
}
