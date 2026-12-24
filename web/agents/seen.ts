import type { AgentView } from "../../contract/state.ts";

const prefix = "agents-guild.seen.";
const atRest: readonly AgentView["status"][] = ["done", "idle"];

export type SeenTurns = ReadonlyMap<string, number>;

export const keyOf = ({ address, createdAtMilliseconds }: Pick<AgentView, "address" | "createdAtMilliseconds">) => `${address} ${createdAtMilliseconds}`;

export function storedTurns(agents: readonly AgentView[], storage: Pick<Storage, "getItem">): SeenTurns {
  return new Map(agents.map((agent) => [keyOf(agent), Number(storage.getItem(prefix + keyOf(agent))) || 0]));
}

export function saveSeenTurns(agents: readonly AgentView[], visible: ReadonlySet<string>, storage: Pick<Storage, "getItem" | "setItem">): void {
  agents
    .filter((agent) => visible.has(keyOf(agent)) && atRest.includes(agent.status))
    .filter((agent) => agent.turn > (Number(storage.getItem(prefix + keyOf(agent))) || 0))
    .forEach((agent) => storage.setItem(prefix + keyOf(agent), String(agent.turn)));
}
