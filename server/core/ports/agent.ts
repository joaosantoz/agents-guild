import type { ChosenModel } from "./models.ts";
import type { Terminal } from "./terminals.ts";

export interface Agent {
  readonly name: string;
  readonly returnsMessageAfterStop: "yes" | "no" | "unknown";
  startCommand(prompt: string): readonly string[];
  asTyped?(text: string): string;
  isProgramOf(terminal: Terminal): boolean;
  recognizes(terminal: Terminal): boolean;
  titleOf(terminal: Terminal): string | null;
}

export const typedText = (agents: readonly Agent[], text: string): string => agents.reduce((typed, agent) => agent.asTyped?.(typed) ?? typed, text);

export interface TeamAgent extends Agent {
  readonly instructionFiles: readonly { readonly name: string; readonly text: string }[];
  beginCommand(conversation: string, choice?: ChosenModel | null): readonly string[];
  // Says if this screen has the question about a limit, with nothing chosen yet.
  isLimitQuestion?(screen: string): boolean;
  // Says if the last thing on this screen is a menu that waits for a choice.
  hasOpenMenu?(screen: string): boolean;
  resumeCommand(conversation: string, choice?: ChosenModel | null): readonly string[];
}
