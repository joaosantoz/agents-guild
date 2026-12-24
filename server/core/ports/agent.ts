import type { Terminal } from "./terminals.ts";

export interface Agent {
  readonly name: string;
  readonly returnsMessageAfterStop: "yes" | "no" | "unknown";
  startCommand(prompt: string): readonly string[];
  isProgramOf(terminal: Terminal): boolean;
  recognizes(terminal: Terminal): boolean;
  titleOf(terminal: Terminal): string | null;
}
