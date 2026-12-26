import type { ImageLimits } from "./images.ts";
import type { ChosenModel } from "./models.ts";
import type { Terminal } from "./terminals.ts";

export interface Agent {
  readonly name: string;
  readonly returnsMessageAfterStop: "yes" | "no" | "unknown";
  startCommand(prompt: string): readonly string[];
  asTyped?(text: string): string;
  // Says if the last thing on this screen is a menu that waits for a choice.
  hasOpenMenu?(screen: string): boolean;
  isProgramOf(terminal: Terminal): boolean;
  recognizes(terminal: Terminal): boolean;
  titleOf(terminal: Terminal): string | null;
}

// What an agent can ask before it begins.
export type StartQuestion = "folderTrust" | "login";

export const typedText = (agents: readonly Agent[], text: string): string => agents.reduce((typed, agent) => agent.asTyped?.(typed) ?? typed, text);

export interface TeamAgent extends Agent {
  readonly instructionFiles: readonly { readonly name: string; readonly text: string }[];
  // False when the command of the configuration already gives a text of its own to the agent.
  readonly takesText: boolean;
  // It can open an image in the folder that it takes, without asking.
  readonly readsImages: boolean;
  readonly imageLimits?: ImageLimits;
  // It can open a text and a PDF in the same folder, without asking.
  readonly readsFiles?: boolean;
  // True when the screen can lose a message at any time, not only after the conversation opened again. Then nothing is typed while "hasOpenMenu" is true.
  readonly looksBeforeEachMessage?: boolean;
  // Says if this screen, with the agent idle after a Stop, proves that its message box has nothing. Without it, the user says so after each Stop.
  hasEmptyBox?(screen: string): boolean;
  // True when one key ends the turn and leaves the agent open, so the page offers Stop.
  readonly stopsTurnSafely?: boolean;
  // "text" goes to the agent beside its instructions, and isn't a message.
  beginCommand(conversation: string, choice?: ChosenModel | null, text?: string | null, images?: string | null): readonly string[];
  // The question on the screen of an agent that opened and said nothing to hc yet.
  startQuestion?(screen: string): StartQuestion | null;
  // Says if this screen has the question about a limit, with nothing chosen yet.
  isLimitQuestion?(screen: string): boolean;
  resumeCommand(conversation: string, choice?: ChosenModel | null, text?: string | null, images?: string | null): readonly string[];
}
