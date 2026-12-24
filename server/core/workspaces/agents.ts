import type { LiveAgent } from "../agents/view.ts";

export type AgentReference = Pick<LiveAgent, "address" | "createdAtMilliseconds">;

const stopped: readonly LiveAgent["status"][] = ["idle", "done", "error"];

export function mayBeWorkingIn(agents: readonly LiveAgent[], machine: string): readonly AgentReference[] {
  return agents.filter((agent) => agent.machine === machine && !stopped.includes(agent.status)).map(({ address, createdAtMilliseconds }) => ({ address, createdAtMilliseconds }));
}

export function wereAllSeen(agents: readonly AgentReference[], seen: readonly AgentReference[]): boolean {
  return agents.every(({ address, createdAtMilliseconds }) => seen.some((other) => other.address === address && other.createdAtMilliseconds === createdAtMilliseconds));
}
