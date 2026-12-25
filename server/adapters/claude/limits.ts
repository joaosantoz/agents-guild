import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { AccountLimit, LimitName, LimitsReading, ReadLimits } from "../../core/ports/usage.ts";
import { type Fields, fieldsOf, textOf } from "../lines/fields.ts";
import { unlessMissing } from "../lines/places.ts";

const longestModel = 100;
const names: ReadonlyMap<unknown, LimitName> = new Map([["session", { kind: "session" }], ["weekly_all", { kind: "week" }]]);

const numberIn = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null);

function nameOf({ kind, scope }: Fields): LimitName {
  const model = textOf(fieldsOf(fieldsOf(scope).model).display_name);
  if (kind === "weekly_scoped" && model && model.length <= longestModel) return { kind: "weekOfModel", model };
  return names.get(kind) ?? { kind: "other" };
}

function limitOf(saved: Fields): AccountLimit {
  return { limit: nameOf(saved), usedPercent: numberIn(saved.percent), resetsAtMilliseconds: numberIn(Date.parse(textOf(saved.resets_at) ?? "")) };
}

function limitsIn(settings: Fields): LimitsReading {
  const saved = fieldsOf(settings.cachedUsageUtilization);
  const account = textOf(fieldsOf(settings.oauthAccount).accountUuid);
  const { limits } = fieldsOf(saved.utilization);
  const readAtMilliseconds = numberIn(saved.fetchedAtMs);
  if (!account || saved.accountUuid !== account || readAtMilliseconds === null || !Array.isArray(limits) || !limits.length) return { kind: "nothingSaved" };
  return { kind: "saved", readAtMilliseconds, limits: limits.map(fieldsOf).map(limitOf) };
}

// The file has the account of the user, and an error of its reading can have a part of the text. Only the limits leave this function.
export function createClaudeLimits(home: string): ReadLimits {
  return async () => {
    try {
      const text = await unlessMissing(readFile(join(home, ".claude.json"), "utf8"), null);
      return text === null ? { kind: "nothingSaved" } : limitsIn(fieldsOf(JSON.parse(text)));
    } catch {
      return { kind: "unreadable" };
    }
  };
}
