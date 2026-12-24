import type { Terminal } from "./terminals.ts";

export interface Agent {
  readonly name: string;
  readonly returnsMessageAfterStop: "yes" | "no" | "unknown";
  startCommand(prompt: string): readonly string[];
  isProgramOf(terminal: Terminal): boolean;
  recognizes(terminal: Terminal): boolean;
  titleOf(terminal: Terminal): string | null;
}

export interface TeamAgent extends Agent {
  readonly instructionFiles: readonly { readonly name: string; readonly text: string }[];
  beginCommand(conversation: string): readonly string[];
  resumeCommand(conversation: string): readonly string[];
}
