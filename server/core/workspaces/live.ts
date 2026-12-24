import type { Machines, Workspace, WorkspaceList } from "../ports/machines.ts";
import type { MachineLink } from "../ports/terminals.ts";

const listInterval = 10_000;

export type KnownWorkspaces = { readonly kind: "checking" } | WorkspaceList;

export type LiveWorkspacesOptions = {
  readonly machines: Pick<Machines, "list">;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onChange: () => void;
};

export type LiveWorkspaces = {
  readonly known: () => KnownWorkspaces;
  readonly stop: () => void;
};

export function acceptsTasks({ state }: Workspace, link: MachineLink["state"] | null): boolean {
  return state === "running" && link === "connected";
}

export function followWorkspaces({ machines, after, onChange }: LiveWorkspacesOptions): LiveWorkspaces {
  let known: KnownWorkspaces = { kind: "checking" };
  let isStopped = false;
  let cancelRead: (() => void) | null = null;

  const read = async (): Promise<void> => {
    const list = await machines.list().catch(() => null);
    if (isStopped) return;
    cancelRead = after(listInterval, () => void read());
    if (!list || JSON.stringify(list) === JSON.stringify(known)) return;
    known = list;
    onChange();
  };

  void read();
  return {
    known: () => known,
    stop: () => {
      isStopped = true;
      cancelRead?.();
    },
  };
}

export function acceptsTasksAt(machine: string | null, known: KnownWorkspaces | null, linkOf: (machine: string) => MachineLink["state"] | null): boolean {
  if (known === null || machine === null) return known === null && machine === null;
  return known.kind === "listed" && known.workspaces.some((workspace) => workspace.machine === machine && acceptsTasks(workspace, linkOf(machine)));
}
