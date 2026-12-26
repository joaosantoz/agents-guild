import type { AgentView } from "../../contract/state.ts";
import { keyOf, type SeenTurns } from "./seen.ts";
import { situationOf, situationsByAttention, type Situation } from "./situation.ts";

export type AgentRow = {
  readonly key: string;
  readonly address: string;
  readonly createdAtMilliseconds: number;
  readonly title: string;
  readonly details: readonly string[];
  readonly situation: Situation;
  readonly text: string;
  readonly message: string | null;
  readonly asks?: string;
  readonly elapsed: string | null;
  readonly isReachable: boolean;
  readonly isRemote: boolean;
  readonly isTask: boolean;
};

export type ReceivedTimes = ReadonlyMap<string, number>;

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

const texts: Readonly<Record<Situation, string>> = {
  needsYou: "Needs you",
  error: "Error",
  didNotStart: "Didn't start, open the terminal",
  finished: "Finished, review",
  working: "Working",
  starting: "Starting",
  stopped: "Stopped",
  withoutStatus: "No status",
};

const withAttention: readonly Situation[] = ["needsYou", "error", "didNotStart", "finished"];
const beforeStatus: readonly Situation[] = ["didNotStart", "starting"];

const statusKeyOf = (agent: AgentView) => `${keyOf(agent)} ${agent.statusChangedAtMilliseconds}`;

export function receivedTimes(previous: ReceivedTimes, agents: readonly AgentView[], now: number): ReceivedTimes {
  return new Map(agents.map((agent) => [statusKeyOf(agent), previous.get(statusKeyOf(agent)) ?? now]));
}

export function elapsedText(milliseconds: number): string {
  if (milliseconds < minute) return "under 1 min";
  if (milliseconds < hour) return `${Math.floor(milliseconds / minute)} min`;
  if (milliseconds < day) return `${Math.floor(milliseconds / hour)} h`;
  return `${Math.floor(milliseconds / day)} d`;
}

function rowOf(agent: AgentView, received: ReceivedTimes, now: number, seen: SeenTurns): AgentRow {
  const { statusChangedAtMilliseconds: reportedAt, blockedKind } = agent;
  const changedAt = reportedAt === null ? null : Math.min(reportedAt, received.get(statusKeyOf(agent)) ?? now);
  const situation = situationOf({ ...agent, statusChangedAtMilliseconds: changedAt }, seen.get(keyOf(agent)) ?? 0, now);
  const since = beforeStatus.includes(situation) ? agent.createdAtMilliseconds : changedAt;
  return {
    key: keyOf(agent),
    address: agent.address,
    createdAtMilliseconds: agent.createdAtMilliseconds,
    title: agent.title,
    details: [agent.agent, agent.machine, agent.location, agent.repository, agent.branch].filter((detail) => detail !== null),
    situation,
    text: situation === "needsYou" && blockedKind ? `${texts.needsYou}: ${blockedKind}` : texts[situation],
    message: situation === "needsYou" || situation === "error" ? agent.statusMessage : null,
    ...(situation === "needsYou" && blockedKind && { asks: blockedKind }),
    elapsed: since === null ? null : elapsedText(now - since),
    isReachable: agent.isReachable,
    isRemote: agent.machine !== null,
    isTask: agent.repository !== null && agent.branch !== null,
  };
}

export function rowsOf(agents: readonly AgentView[], received: ReceivedTimes, now: number, seen: SeenTurns = new Map()): readonly AgentRow[] {
  const newestFirst = agents.toSorted((first, second) => second.createdAtMilliseconds - first.createdAtMilliseconds);
  const rows = newestFirst.map((agent) => rowOf(agent, received, now, seen));
  return situationsByAttention.flatMap((situation) => rows.filter((row) => row.situation === situation));
}

export function attentionText(rows: readonly AgentRow[]): string | null {
  const count = rows.filter(({ situation }) => withAttention.includes(situation)).length;
  if (count === 0) return null;
  return count === 1 ? "1 needs attention" : `${count} need attention`;
}
