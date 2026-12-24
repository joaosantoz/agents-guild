import type { AgentView, WorkspaceView } from "../../contract/state.ts";

const texts: Readonly<Record<WorkspaceView["state"], string>> = {
  starting: "Starting",
  running: "Running",
  stopping: "Stopping",
  stopped: "Stopped",
  failed: "Failed",
  deleting: "Deleting",
  unknown: "Unknown state",
};

const reasons: Readonly<Record<NonNullable<WorkspaceView["problem"]>["reason"], string>> = {
  notStarted: "The command of Coder didn't start.",
  failed: "The command of Coder failed.",
  unconfirmed: "Coder didn't confirm it in time, and it may still happen.",
};

export const stateText = (state: WorkspaceView["state"]): string => texts[state];

export const canTurnOn = ({ state }: WorkspaceView): boolean => state === "stopped" || state === "failed";

export const canTurnOff = ({ state }: WorkspaceView): boolean => state === "running" || state === "failed";

export function problemText({ name, problem }: WorkspaceView): string | null {
  if (!problem) return null;
  const command = problem.action === "turnOn" ? "start" : "stop";
  return `Turning ${problem.action === "turnOn" ? "on" : "off"}: ${reasons[problem.reason]} To see why, run in a terminal: coder ${command} ${name}`;
}

export function deletionText({ deletionAtMilliseconds: time }: WorkspaceView, now: number): string | null {
  if (time === null) return null;
  if (time <= now) return "Coder can delete it at any moment";
  return `Coder deletes it on ${new Date(time).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" })}`;
}

export function agentsToShow({ mayBeWorking }: WorkspaceView, agents: readonly AgentView[]): readonly AgentView[] {
  return agents.filter((agent) => mayBeWorking.some(({ address, createdAtMilliseconds }) => agent.address === address && agent.createdAtMilliseconds === createdAtMilliseconds));
}

export function agentText({ status }: AgentView): string {
  if (status === "working") return "Working";
  return status === "blocked" ? "Needs you" : "May be working";
}
