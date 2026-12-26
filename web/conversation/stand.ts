import type { BotView } from "../../contract/team.ts";
import type { AgentRow } from "../agents/rows.ts";
import { limitStandText } from "../limits/text.ts";
import type { BotRow } from "../list/bot-row.ts";
import { backText } from "../reminders/text.ts";
import { oldestWork } from "../team/background.ts";

export type Stand = { readonly text: string; readonly time: string | null; readonly isWork: boolean; readonly isProblem: boolean; readonly canTurnOn: boolean; readonly back: string | null };

const withName: Readonly<Record<string, (name: string) => string>> = {
  "Needs you": (name) => `${name} needs you`,
  "Has a problem": (name) => `${name} has a problem`,
  "Didn't start": (name) => `${name} didn't start`,
  Off: (name) => `${name} is off.`,
  "Not known": (name) => `It isn't known what ${name} does now.`,
};

// The line above the field. The time is apart, because a screen reader hears only the state.
export function standOf(bot: BotView, { state, elapsed, limit }: BotRow, agent: AgentRow | null, now: number): Stand {
  const plain = { text: withName[state]?.(bot.name) ?? state, time: elapsed, isWork: false, isProblem: state === "Has a problem", canTurnOn: bot.state.kind === "off" && bot.model.change?.kind !== "changing", back: null };
  if (limit) return { ...plain, text: limitStandText(limit, bot.name, now) };
  if (state === "In the background") return { ...plain, text: `In the background · ${oldestWork(bot, now)?.name ?? ""}`, isWork: true };
  const isAtRest = state === "Stopped" || state === "New answer";
  return isAtRest ? { ...plain, text: "Stopped", time: agent?.elapsed ? `${agent.elapsed} ago` : null, back: backText(bot, now) } : plain;
}
