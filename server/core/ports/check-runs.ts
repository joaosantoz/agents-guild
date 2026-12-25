import type { Card, CardKey, CardView, CardWrite } from "./board.ts";
import type { SavedCheck } from "./card-checks.ts";
import type { WorktreePlace } from "./check-worktrees.ts";
import type { CheckProcess, CheckRequest, CheckResult } from "./checks.ts";
import type { RunEnd } from "./runs.ts";

export const checkRunStates = ["waiting", "running", "passed", "failed", "cut", "stopped", "did not run"] as const;
export const failedEndings = ["exit code", "signal", "time limit"] as const;
export const notRunReasons = ["check removed", "check not confirmed", "folder not found", "folder changed", "command not found", "not started"] as const;

export type NotRunReason = (typeof notRunReasons)[number];

export type HowItEnded =
  | { readonly state: "passed" | "cut" | "stopped" }
  | { readonly state: "failed"; readonly ending: "exit code" | "signal"; readonly code: number }
  | { readonly state: "failed"; readonly ending: "time limit" }
  | { readonly state: "did not run"; readonly ending: NotRunReason };

export type CheckInLine = { readonly id: number; readonly card: number; readonly folder: string };

// `folder` is where the command runs, and `base` is the one that the user confirmed.
export type WaitingCheck = CheckInLine & { readonly base: string; readonly worktree: WorktreePlace | null };

// A process of a Check that ended, and that nobody saw gone.
export type OldProcess = CheckInLine & { readonly process: CheckProcess };

export type BeginView = { readonly check: SavedCheck; readonly hasCheck: boolean; readonly botFolder: string; readonly worktree: WorktreePlace | null };

export type LastCheck = { readonly how: HowItEnded; readonly command: string; readonly folder: string; readonly isWorktree: boolean; readonly output: string; readonly result: string; readonly bot: number };

// The last Check of a run. `card` is the id of the card in the database, and `how` is null until the Check ends.
export type SavedCheckRun = {
  readonly card: number;
  readonly check: number;
  readonly command: string;
  readonly folder: string;
  readonly isWorktree: boolean;
  readonly how: HowItEnded | null;
  readonly result: string;
  readonly isByUser: boolean;
  readonly wasReturned: boolean;
  readonly startedAtMilliseconds: number | null;
  readonly endedAtMilliseconds: number | null;
  readonly left: number | null;
  readonly output: string;
  readonly failures: number;
};

export type EndedCheckView = {
  readonly key: string;
  readonly run: number;
  readonly card: CardView;
  readonly command: string;
  readonly folder: string;
  readonly isWorktree: boolean;
  readonly allowsWorktree: boolean;
  readonly result: string;
  readonly isByUser: boolean;
  readonly earlierFailures: number;
};

export type CheckEffect = {
  readonly how: HowItEnded;
  readonly next:
    | { readonly kind: "end"; readonly end: RunEnd; readonly write: CardWrite | null }
    | { readonly kind: "return"; readonly text: string }
    | { readonly kind: "ask" };
};

export type RunAgainView = Pick<CardView, "card" | "run"> & { readonly check: SavedCheck | null; readonly botFolder: string | null; readonly isInWorktree: boolean };

type Refused = { readonly kind: string };

export interface CheckRunStore {
  waitingChecks(): readonly WaitingCheck[];
  runningChecks(): readonly number[];
  oldProcesses(): readonly OldProcess[];
  processGone(check: number): void;
  beginCheck(check: number, decide: (view: BeginView) => NotRunReason | null, nowMilliseconds: number): CheckRequest | null;
  // It throws when the Check was stopped before, so the command never begins.
  saveProcess(check: number, process: CheckProcess): void;
  endCheck(check: number, result: Pick<CheckResult, "output" | "left">, decide: (view: EndedCheckView) => CheckEffect, nowMilliseconds: number): void;
  stopCheck(key: CardKey, run: number, nowMilliseconds: number): "stopped" | "cardNotFound" | "notRunning";
  runCheckAgain<Refusal extends Refused>(key: CardKey, decide: (view: RunAgainView) => { readonly kind: "runAgain"; readonly check: number } | Refusal, nowMilliseconds: number): { readonly kind: "asked"; readonly card: Card | null } | { readonly kind: "cardNotFound" } | Refusal;
}
