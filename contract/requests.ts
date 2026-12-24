import type { AgentReference } from "./state.ts";

export type NewTaskRequest = {
  readonly machine: string | null;
  readonly repository: string;
  readonly baseReference: string;
  readonly branch: string;
  readonly agent: string;
  readonly prompt: string;
};

export type NewTaskAnswer = {
  readonly address: string;
  readonly worktreePath: string;
};

export type BaseAnswer = {
  readonly commit: string;
  readonly committedAtMilliseconds: number;
};

export type MessageRequest = {
  readonly createdAtMilliseconds: number;
  readonly text: string;
};

export type MessageAnswer =
  | { readonly kind: "sent" }
  | { readonly kind: "waiting" }
  | { readonly kind: "refused"; readonly reason: string }
  | { readonly kind: "unconfirmed" };

export type TurnOffRequest = {
  readonly agentsSeen: readonly AgentReference[];
};

export type ErrorAnswer = {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly worktreePath?: string;
  };
};
