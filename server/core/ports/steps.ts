import type { Doing } from "./background.ts";

export type ShownText = { readonly text: string; readonly characters: number };

// `others` are the kinds of what isn't text, such as "image".
export type StepResult = ShownText & { readonly others: readonly string[] };

// `noResult` is a step whose result isn't in the conversation: it still runs, or it never wrote one.
export type StepState = "running" | "done" | "failed" | "noResult" | "notKnown";

export type OpenedStep = {
  readonly tool: string;
  readonly doing: Doing;
  readonly input: ShownText;
  // The files whose content the input or the result can have. `notKnown` is a tool of files without a path that the app understands.
  readonly files: readonly string[] | "notKnown";
  // The one that it read, edited or wrote, as the agent wrote its path.
  readonly file?: string;
  readonly state: StepState;
  readonly result: StepResult | "tooLarge" | null;
};

export type StepSought = { readonly id: string; readonly atMilliseconds: number };
export const longestShown = 20_000;
