import type { AccountLimit, LimitName, LimitsOfAgent } from "../../contract/usage.ts";
import { elapsedText } from "../agents/rows.ts";
import { whenText } from "./hours.ts";
import { agentName } from "./names.ts";

export type LimitLine = { readonly name: string; readonly percent: number | null; readonly tone: "normal" | "high" | "reached"; readonly used: string; readonly resets: string | null };

export type LimitRow = { readonly agent: string; readonly details: string; readonly isOld: boolean; readonly lines: readonly LimitLine[] | null };

const hour = 60 * 60_000;
const highFrom = 80;
const order: readonly LimitName["kind"][] = ["session", "week", "weekOfModel", "other"];

const without: Readonly<Record<"nothingSaved" | "neverRead" | "notTold", (name: string) => string>> = {
  nothingSaved: (name) => `${name} has no limits saved for this account.`,
  neverRead: (name) => `The app couldn't read the limits of ${name}.`,
  notTold: (name) => `${name} doesn't tell its limits.`,
};

function nameOf(limit: LimitName): string {
  if (limit.kind === "weekOfModel") return `Week, ${limit.model}`;
  return { session: "Session", week: "Week", other: "Another limit" }[limit.kind];
}

function byPlace(one: AccountLimit, other: AccountLimit): number {
  const places = order.indexOf(one.limit.kind) - order.indexOf(other.limit.kind);
  return places || (one.limit.kind === "other" ? (other.usedPercent ?? -1) - (one.usedPercent ?? -1) : 0);
}

function toneOf(percent: number): LimitLine["tone"] {
  if (percent >= 100) return "reached";
  return percent >= highFrom ? "high" : "normal";
}

function lineOf({ limit, usedPercent, resetsAtMilliseconds: resetsAt }: AccountLimit, isOld: boolean, now: number): LimitLine {
  const name = nameOf(limit);
  const wasReset = resetsAt !== null && resetsAt <= now;
  const resets = resetsAt === null ? null : whenText(wasReset ? "Reset" : "Resets", resetsAt, now);
  if (usedPercent === null || wasReset) return { name, percent: null, tone: "normal", used: "Not known", resets };
  const percent = Math.floor(usedPercent);
  const tone = toneOf(percent);
  // The use only goes up until the reset, so an old number is the least that it can be.
  const used = `${isOld && resetsAt !== null ? "At least " : ""}${percent}% used`;
  return { name, percent: Math.min(percent, 100), tone, used: tone === "reached" ? "Reached" : used, resets };
}

export function limitRow(limits: LimitsOfAgent, now: number): LimitRow {
  const agent = agentName(limits.agent);
  if (limits.kind !== "read" && limits.kind !== "old") return { agent, details: without[limits.kind](agent), isOld: false, lines: null };
  const age = now - limits.readAtMilliseconds;
  const isOld = age > hour;
  const read = whenText("Read", limits.readAtMilliseconds, now);
  return { agent, details: isOld ? `${read}, ${elapsedText(age)} ago` : read, isOld, lines: limits.limits.toSorted(byPlace).map((limit) => lineOf(limit, isOld, now)) };
}
