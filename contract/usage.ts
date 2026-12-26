// With `writtenNotTold`, some answers didn't tell what they wrote to the cache. That part is in the input.
export type UsageTokens = { readonly input: number; readonly cacheWritten: number; readonly cacheRead: number; readonly output: number; readonly writtenNotTold?: true };

export type UsageOfModel = { readonly model: string; readonly tokens: UsageTokens };

export type UsageReading =
  | { readonly kind: "read"; readonly readAtMilliseconds: number }
  | { readonly kind: "old"; readonly readAtMilliseconds: number }
  | { readonly kind: "notReadYet" | "neverRead" | "notTold" };

// An agent with untold requests spends more than its sum, and says nothing about them.
export type UsageBot = { readonly bot: number; readonly name: string; readonly isRemoved: boolean; readonly reading: UsageReading; readonly agentsThatDoNotTell: readonly string[]; readonly agentWithUntoldRequests?: string };

export type UsageOfBot =
  | { readonly kind: "known"; readonly bot: number; readonly tokens: UsageTokens; readonly models: readonly UsageOfModel[] }
  | { readonly kind: "notKnown"; readonly bot: number };

export type UsagePeriod =
  | { readonly kind: "known"; readonly firstDay: string; readonly team: UsageTokens; readonly bots: readonly UsageOfBot[] }
  | { readonly kind: "notKnown"; readonly firstDay: string }
  | { readonly kind: "noAnswers" };

export type UsageOfTeam =
  | { readonly kind: "firstReading" | "neverRead" | "noProject" }
  | { readonly kind: "ready" | "old"; readonly readAtMilliseconds: number; readonly bots: readonly UsageBot[]; readonly today: UsagePeriod; readonly lastSevenDays: UsagePeriod; readonly allTime: UsagePeriod };

export type LimitName = { readonly kind: "session" | "week" | "other" } | { readonly kind: "weekOfModel"; readonly model: string };

// Null means that the agent saved the limit without this part.
export type AccountLimit = { readonly limit: LimitName; readonly usedPercent: number | null; readonly resetsAtMilliseconds: number | null };

type SavedLimits = { readonly readAtMilliseconds: number; readonly limits: readonly AccountLimit[] };

export type LimitsOfAgent = { readonly agent: string } & (
  | ({ readonly kind: "read" | "old" } & SavedLimits)
  | { readonly kind: "nothingSaved" | "neverRead" | "notTold" }
);

export type UsageAction = { readonly kind: "readUsage"; readonly period: { readonly from: string; readonly to: string } | null };

// The last reading is there only when the numbers aren't known yet, so a period that ended is always the same.
export type PeriodOfBot = { readonly use: UsageOfBot; readonly name: string; readonly isRemoved: boolean; readonly lastReadAtMilliseconds: number | null; readonly agentsThatDoNotTell: readonly string[]; readonly agentWithUntoldRequests?: string };

// The hours of the period are of the server, in this time zone.
export type UsageAnswer =
  | ({ readonly kind: "usage"; readonly timeZone: string } & UsageView)
  | { readonly kind: "usageOfPeriod"; readonly timeZone: string; readonly from: string; readonly to: string; readonly firstDay: string | null; readonly team: UsageTokens; readonly bots: readonly PeriodOfBot[] };

export type UsageView = { readonly nowMilliseconds: number; readonly limits: readonly LimitsOfAgent[]; readonly usage: UsageOfTeam };
