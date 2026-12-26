import type { Doing } from "./background.ts";

export type Silence = {
  readonly bot: number;
  // How far the conversation was read. Any new line changes it.
  readonly progress: string;
  readonly sinceMilliseconds: number;
  readonly doing: Doing | "thinking" | null;
};

export type SilentCard = { readonly starter: number; readonly bot: string; readonly card: string };

export type SilenceStore = {
  readonly all: () => readonly Silence[];
  // The card of the turn that runs now, when another bot started it.
  readonly cardOf: (bot: number) => SilentCard | null;
  readonly save: (silence: Silence, notice: { readonly bot: number; readonly text: string } | null, nowMilliseconds: number) => void;
  readonly forget: (bot: number) => void;
};
