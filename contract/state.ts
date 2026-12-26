import type { InboxView } from "./inbox.ts";
import type { RoomView } from "./rooms.ts";
import type { TeamState } from "./team.ts";

export type AgentView = {
  readonly address: string;
  readonly createdAtMilliseconds: number;
  readonly machine: string | null;
  readonly isReachable: boolean;
  readonly agent: string;
  readonly title: string;
  readonly hasReportedStatus: boolean | "unknown";
  readonly status: "working" | "blocked" | "error" | "done" | "idle" | "unknown" | null;
  readonly blockedKind: string | null;
  readonly statusMessage: string | null;
  readonly statusChangedAtMilliseconds: number | null;
  readonly noMessageBoxBecause: "unreachable" | "notStartedAsAgent" | "ownedByAnotherServer" | "outlivesItsProgram" | "programNotRunning" | "unknown" | null;
  readonly heldBecause: "unconfirmedMessage" | "stopped" | "typedText" | "serverStarted" | null;
  readonly turn: number;
  readonly turnSeenInHerdr: number;
  readonly location: string | null;
  readonly repository: string | null;
  readonly branch: string | null;
};

export type AgentReference = Pick<AgentView, "address" | "createdAtMilliseconds">;

export type WorkspaceView = {
  readonly name: string;
  readonly machine: string;
  readonly template: string;
  readonly state: "starting" | "running" | "stopping" | "stopped" | "failed" | "deleting" | "unknown";
  readonly acceptsTasks: boolean;
  readonly deletionAtMilliseconds: number | null;
  readonly problem: { readonly action: "turnOn" | "turnOff"; readonly reason: "notStarted" | "failed" | "unconfirmed" } | null;
  readonly mayBeWorking: readonly AgentReference[];
};

// If the server asks the system not to sleep while the team works, and why not. `failed` is the request that the system refused, and the server tries again.
export type AwakeView = { readonly kind: "on" } | { readonly kind: "off"; readonly because: "notNeeded" | "lowBattery" | "failed" | "turnedOff" | "otherSystem" };

export type ApplicationState = {
  readonly terminals: "connected" | "reconnecting";
  readonly coder: { readonly kind: "off" } | { readonly kind: "checking" } | { readonly kind: "ready" } | { readonly kind: "unavailable"; readonly instruction: string };
  readonly agents: readonly AgentView[];
  readonly workspaces: readonly WorkspaceView[];
  readonly team: TeamState;
  readonly board: string | null;
  readonly notes: string | null;
  readonly usage: string | null;
  readonly inbox: InboxView | null;
  readonly rooms: readonly RoomView[] | null;
  // Changes when the page has to read the remembered browsers again. Null without a team.
  readonly browsers: string | null;
  // Null without a team.
  readonly awake: AwakeView | null;
};
