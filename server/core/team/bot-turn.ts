import type { Doing } from "../ports/background.ts";
import type { Terminal } from "../ports/terminals.ts";

export type Step = { readonly kind: "notKnown" | "onlyBackground" } | { readonly kind: "step"; readonly doing: Doing | "thinking" };

export type TurnView = { readonly kind: "none" | "notKnown" } | { readonly kind: "running"; readonly doing: Doing | "thinking" | null; readonly stop?: string };

export function turnOfBot(hasSession: boolean, terminal: Terminal | null, step: Step, stop: string | null = null): TurnView {
  if (!hasSession) return { kind: "none" };
  const status = terminal?.status?.state ?? "unknown";
  if (status === "unknown") return { kind: "notKnown" };
  if (status !== "working" || step.kind === "onlyBackground") return { kind: "none" };
  return { kind: "running", doing: step.kind === "step" ? step.doing : null, ...(stop !== null && { stop }) };
}
