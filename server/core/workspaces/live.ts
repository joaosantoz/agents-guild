import type { LiveAgent } from "../agents/view.ts";
import type { Machines, TurnReport, Workspace, WorkspaceList } from "../ports/machines.ts";
import type { MachineLink } from "../ports/terminals.ts";
import { type AgentReference, mayBeWorkingIn, wereAllSeen } from "./agents.ts";

const listInterval = 10_000;

const actions = {
  turnOn: { from: ["stopped", "failed"], during: "starting", to: "running" },
  turnOff: { from: ["running", "failed"], during: "stopping", to: "stopped" },
} as const satisfies Record<string, { readonly from: readonly Workspace["state"][]; readonly during: Workspace["state"]; readonly to: Workspace["state"] }>;

type Action = keyof typeof actions;
type Problem = { readonly action: Action; readonly reason: Exclude<TurnReport, "accepted"> };
type Turn = { readonly action: Action; readonly hasEnded: boolean };

export type LiveWorkspace = Workspace & { readonly problem: Problem | null };

export type KnownWorkspaces = { readonly kind: "checking" } | Exclude<WorkspaceList, { readonly kind: "listed" }> | { readonly kind: "listed"; readonly workspaces: readonly LiveWorkspace[] };

export type Refusal = "notFound" | "wrongState" | "inProgress" | "listUnavailable" | "creatingTask" | "newAgents";

export type LiveWorkspacesOptions = {
  readonly machines: Machines;
  readonly agents: () => readonly LiveAgent[];
  readonly isCreatingTask: (machine: string) => boolean;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onChange: () => void;
};

export type LiveWorkspaces = {
  readonly known: () => KnownWorkspaces;
  readonly turnOn: (name: string) => Promise<Refusal | null>;
  readonly turnOff: (name: string, seen: readonly AgentReference[]) => Promise<Refusal | null>;
  readonly stop: () => void;
};

export function acceptsTasks({ state }: Workspace, link: MachineLink["state"] | null): boolean {
  return state === "running" && link === "connected";
}

export function followWorkspaces({ machines, agents, isCreatingTask, after, onChange }: LiveWorkspacesOptions): LiveWorkspaces {
  const turns = new Map<string, Turn>();
  const problems = new Map<string, Problem>();
  let list: { readonly kind: "checking" } | WorkspaceList = { kind: "checking" };
  let isStopped = false;
  let readings = 0;
  let lastReading = 0;
  let cancelRead: (() => void) | null = null;

  const viewOf = (workspace: Workspace): LiveWorkspace => {
    const turn = turns.get(workspace.name);
    const problem = problems.get(workspace.name) ?? null;
    const isTurning = turn && workspace.state !== actions[turn.action].to;
    return { ...workspace, state: isTurning ? actions[turn.action].during : workspace.state, problem };
  };

  const known = (): KnownWorkspaces => (list.kind === "listed" ? { ...list, workspaces: list.workspaces.map(viewOf) } : list);

  const change = (apply: () => void) => {
    const before = JSON.stringify(known());
    apply();
    if (JSON.stringify(known()) !== before) onChange();
  };

  const read = async (ask: () => Promise<WorkspaceList>): Promise<WorkspaceList | null> => {
    readings += 1;
    const reading = readings;
    const ended = [...turns].filter(([, { hasEnded }]) => hasEnded).map(([name]) => name);
    const next = await ask().catch(() => null);
    if (isStopped || !next) return null;
    if (reading < lastReading) return next;
    lastReading = reading;
    change(() => {
      list = next;
      if (next.kind !== "listed") return;
      ended.forEach((name) => turns.delete(name));
      next.workspaces.filter(({ name, state }) => state === actions[problems.get(name)?.action ?? "turnOn"].to).forEach(({ name }) => problems.delete(name));
    });
    return next;
  };

  const poll = async (): Promise<void> => {
    await read(machines.list);
    if (!isStopped) cancelRead = after(listInterval, () => void poll());
  };

  const refusalOf = (workspace: Workspace, action: Action, seen: readonly AgentReference[]): Refusal | null => {
    if (!actions[action].from.some((state) => state === workspace.state)) return "wrongState";
    if (action === "turnOn") return null;
    if (isCreatingTask(workspace.machine)) return "creatingTask";
    return wereAllSeen(mayBeWorkingIn(agents(), workspace.machine), seen) ? null : "newAgents";
  };

  const run = async (name: string, action: Action): Promise<void> => {
    const report = await machines[action](name).catch((): TurnReport => "failed");
    if (isStopped) return;
    change(() => {
      turns.set(name, { action, hasEnded: true });
      if (report !== "accepted") problems.set(name, { action, reason: report });
    });
    await read(machines.list);
  };

  const turn = async (name: string, action: Action, seen: readonly AgentReference[]): Promise<Refusal | null> => {
    if (turns.has(name)) return "inProgress";
    if (list.kind === "listed" && !list.workspaces.some((workspace) => workspace.name === name)) return "notFound";
    change(() => turns.set(name, { action, hasEnded: false }));
    const refuse = (refusal: Refusal) => {
      change(() => turns.delete(name));
      return refusal;
    };
    const next = await read(machines.listBeforeTurning);
    if (next?.kind !== "listed") return refuse("listUnavailable");
    const workspace = next.workspaces.find((candidate) => candidate.name === name);
    if (!workspace) return refuse("notFound");
    const refusal = refusalOf(workspace, action, seen);
    if (refusal) return refuse(refusal);
    change(() => problems.delete(name));
    void run(workspace.name, action);
    return null;
  };

  void poll();
  return {
    known,
    turnOn: (name) => turn(name, "turnOn", []),
    turnOff: (name, seen) => turn(name, "turnOff", seen),
    stop: () => {
      isStopped = true;
      cancelRead?.();
      machines.stop();
    },
  };
}

export function acceptsTasksAt(machine: string | null, known: KnownWorkspaces | null, linkOf: (machine: string) => MachineLink["state"] | null): boolean {
  if (known === null || machine === null) return known === null && machine === null;
  return known.kind === "listed" && known.workspaces.some((workspace) => workspace.machine === machine && acceptsTasks(workspace, linkOf(machine)));
}
