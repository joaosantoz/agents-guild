export type Workspace = {
  readonly name: string;
  readonly machine: string;
  readonly template: string;
  readonly state: "starting" | "running" | "stopping" | "stopped" | "failed" | "deleting" | "unknown";
  readonly deletionAtMilliseconds: number | null;
};

export type WorkspaceList =
  | { readonly kind: "listed"; readonly workspaces: readonly Workspace[] }
  | { readonly kind: "unavailable"; readonly instruction: string };

export type TurnReport = "accepted" | "notStarted" | "failed" | "unconfirmed";

export interface Machines {
  list(): Promise<WorkspaceList>;
  listBeforeTurning(): Promise<WorkspaceList>;
  turnOn(workspace: string): Promise<TurnReport>;
  turnOff(workspace: string): Promise<TurnReport>;
  stop(): void;
}
