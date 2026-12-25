import type { SessionStore } from "../ports/sessions.ts";
import type { Terminal } from "../ports/terminals.ts";
import type { BackgroundFollower } from "./background.ts";
import { isSameTerminal } from "./rules.ts";
import type { Stillness } from "./turn-end.ts";

export type StillnessOptions = {
  readonly sessions: Pick<SessionStore, "bot">;
  readonly background: Pick<BackgroundFollower, "isAtRest">;
  readonly terminals: () => readonly Terminal[];
  readonly isConnected: () => boolean;
  readonly now: () => number;
};

export function stillnessIn({ sessions, background, terminals, isConnected, now }: StillnessOptions) {
  return ({ bot, session }: { readonly bot: number; readonly session: number }, conversationChangedAtMilliseconds: number): Stillness => {
    const saved = sessions.bot(bot)?.session;
    const known = saved?.id === session && isConnected() ? saved.terminal : null;
    const terminal = known ? terminals().find((one) => isSameTerminal(one, known)) : undefined;
    const status = background.isAtRest(bot, session) ? "done" : (terminal?.status?.state ?? null);
    return { status: terminal ? status : null, statusChangedAtMilliseconds: terminal?.statusChangedAtMilliseconds ?? now(), conversationChangedAtMilliseconds };
  };
}
