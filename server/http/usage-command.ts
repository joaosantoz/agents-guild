import type { UsageAction } from "../../contract/usage.ts";

const hasOnly = (value: object, names: readonly string[]): boolean => Object.keys(value).every((name) => names.includes(name));

// A field that isn't known, such as a project, is refused and never ignored.
export function usageActionOf(value: unknown): UsageAction | null {
  if (typeof value !== "object" || value === null || !("kind" in value && "period" in value)) return null;
  const { kind, period } = value;
  if (kind !== "readUsage" || !hasOnly(value, ["kind", "period"])) return null;
  if (period === null) return { kind, period };
  if (typeof period !== "object" || !period || !("from" in period && "to" in period) || !hasOnly(period, ["from", "to"])) return null;
  const { from, to } = period;
  return typeof from === "string" && typeof to === "string" ? { kind, period: { from, to } } : null;
}
