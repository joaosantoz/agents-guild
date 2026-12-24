import type { AgentView } from "../../contract/state.ts";

export const situationsByAttention = ["needsYou", "error", "didNotStart", "finished", "working", "starting", "stopped", "withoutStatus"] as const;

export type Situation = (typeof situationsByAttention)[number];

const startLimit = 90_000;
const pauseLimit = 5000;

export function situationOf(agent: AgentView, lastTurnSeen: number, now: number): Situation {
  const { status, hasReportedStatus, statusChangedAtMilliseconds: changedAt } = agent;
  const hasStopped = status === "done" || status === "idle";
  const isNew = agent.turn > Math.max(lastTurnSeen, agent.turnSeenInHerdr);
  const isShortPause = changedAt !== null && now - changedAt < pauseLimit;
  if (status === "blocked") return "needsYou";
  if (status === "error") return "error";
  if (hasReportedStatus === false && now - agent.createdAtMilliseconds > startLimit) return "didNotStart";
  if (status === "working" || (hasStopped && isNew && isShortPause)) return "working";
  if (hasStopped) return isNew ? "finished" : "stopped";
  return hasReportedStatus === false ? "starting" : "withoutStatus";
}
