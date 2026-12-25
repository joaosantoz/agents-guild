import type { UsageLimit } from "../../core/ports/conversations.ts";
import { type Fields, fieldsOf, textOf } from "../lines/fields.ts";

const hour = 60 * 60_000;
const slack = hour;
const longestName = 200;

function periodOf(type: string): number | null {
  if (type === "five_hour") return 5 * hour;
  return type.startsWith("seven_day") ? 7 * 24 * hour : null;
}

// A time that the kind of limit can't have is worse than no time: the bot would wait for nothing.
function untilOf({ resetsAt, rateLimitType }: Fields, atMilliseconds: number): number | null {
  const period = periodOf(textOf(rateLimitType) ?? "");
  if (typeof resetsAt !== "number" || !Number.isFinite(resetsAt) || period === null) return null;
  const untilMilliseconds = Math.round(resetsAt * 1000);
  return untilMilliseconds > atMilliseconds && untilMilliseconds <= atMilliseconds + period + slack ? untilMilliseconds : null;
}

export function limitOf(line: Fields, atMilliseconds: number): UsageLimit | null {
  if (line.apiError !== "usage_limit_reached") return null;
  const { limit_kind: kind, limit_model: model } = fieldsOf(line.apiErrorParams);
  const untilMilliseconds = untilOf(fieldsOf(line.quotaLimits), atMilliseconds);
  return kind === "model" ? { of: "model", model: textOf(model)?.slice(0, longestName) || null, untilMilliseconds } : { of: "account", model: null, untilMilliseconds };
}
