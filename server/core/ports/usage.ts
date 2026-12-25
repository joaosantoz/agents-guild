export type UsageTokens = { readonly input: number; readonly cacheWritten: number; readonly cacheRead: number; readonly output: number };

export type UsageAnswer = { readonly id: string; readonly atMilliseconds: number; readonly model: string; readonly tokens: UsageTokens };

export type UsageFile = { readonly path: string; readonly size: number };

export type UsageStep = {
  readonly answers: readonly UsageAnswer[];
  readonly position: string;
  readonly bytes: number;
  readonly next: "more" | "end" | "unknownFormat";
};

export interface UsageFiles {
  list(folder: string): Promise<readonly UsageFile[]>;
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

export type UsageSource = { readonly files: UsageFiles; readonly readLimits: ReadLimits };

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

export type DatedAnswer = Omit<UsageAnswer, "atMilliseconds"> & { readonly day: string };

export type UsageSum = { readonly bot: number; readonly model: string; readonly tokens: UsageTokens };

export interface UsageStore {
  bots(): readonly UsedBot[];
  hasProject(project: number): boolean;
  file(path: string): KnownFile | null;
  save(path: string, bot: number, position: string | null, answers: readonly DatedAnswer[]): void;
  saveReadings(readings: ReadonlyMap<number, number>): void;
  firstDay(project: number): string | null;
  sums(project: number, firstDay: string): readonly UsageSum[];
  limits(agent: string): SavedLimits | null;
  saveLimits(agent: string, saved: SavedLimits | null): void;
}
