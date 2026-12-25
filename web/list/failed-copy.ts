import type { FailedCopy } from "../../contract/team.ts";

export const failedCopyTitle = "The daily copy of the team's data failed.";

// The day comes as 2026-01-31. Read as a moment, it would be midnight in UTC, which is the day before in the west.
function lastGoodText(day: string | null, now: number): string {
  if (day === null) return "No good copy is known.";
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  const isThisYear = year === new Date(now).getFullYear();
  return `The last good copy is from ${new Date(year, month - 1, date).toLocaleDateString("en", { month: "short", day: "numeric", ...(!isThisYear && { year: "numeric" }) })}.`;
}

export const failedCopyText = ({ lastGoodDay }: Pick<FailedCopy, "lastGoodDay">, now: number): string => `${lastGoodText(lastGoodDay, now)} The app tries again every 30 minutes, and the bots go on working.`;
