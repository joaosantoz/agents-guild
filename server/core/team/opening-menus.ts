import type { Session, Terminal } from "../ports/terminals.ts";
import { isSameTerminal } from "./rules.ts";
import { hasStopped } from "./turn-end.ts";

const lookAgain = 5000;
const readAgain = 1000;
const longestUnread = 10_000;

export type SeenScreen = "menu" | "unread" | "clear";

type Held = { readonly terminal: Session; readonly isMenu: boolean; readonly sinceMilliseconds: number; readonly nextLookAtMilliseconds: number };

// The bots whose first message waits, because a menu may be open in a conversation that opened again.
export type OpeningMenus = {
  readonly saw: (bot: number, terminal: Session, seen: SeenScreen) => void;
  // Null for a terminal whose first message isn't held.
  readonly nextLook: (bot: number, terminal: Session | null) => number | null;
  // hc repeats what the agent says, which can be "idle" with a menu open.
  readonly shown: (terminal: Terminal) => Terminal;
  readonly shownIn: (terminals: readonly Terminal[]) => readonly Terminal[];
};

export function seenOn(screen: string | null, hasOpenMenu: (screen: string) => boolean): SeenScreen {
  if (screen === null || !screen.trim()) return "unread";
  return hasOpenMenu(screen) ? "menu" : "clear";
}

export function createOpeningMenus(now: () => number): OpeningMenus {
  const held = new Map<number, Held>();

  const heldAt = (bot: number, terminal: Session | null): Held | null => {
    const known = held.get(bot);
    const isPresent = known && terminal && known.terminal.createdAtMilliseconds === terminal.createdAtMilliseconds && known.terminal.address.terminal === terminal.address.terminal;
    return isPresent ? known : null;
  };

  const needsUser = ({ isMenu, sinceMilliseconds }: Held) => isMenu || now() - sinceMilliseconds >= longestUnread;

  function shown(terminal: Terminal): Terminal {
    const known = [...held.values()].find((one) => isSameTerminal(terminal, one.terminal));
    if (!known || !terminal.status || !hasStopped(terminal.status.state) || !needsUser(known)) return terminal;
    return { ...terminal, status: { ...terminal.status, state: "blocked", blockedKind: null, message: null } };
  }

  return {
    saw: (bot, terminal, seen) => {
      if (seen === "clear") return void held.delete(bot);
      const sinceMilliseconds = heldAt(bot, terminal)?.sinceMilliseconds ?? now();
      const next = { terminal, isMenu: seen === "menu", sinceMilliseconds };
      held.set(bot, { ...next, nextLookAtMilliseconds: now() + (needsUser({ ...next, nextLookAtMilliseconds: 0 }) ? lookAgain : readAgain) });
    },
    nextLook: (bot, terminal) => heldAt(bot, terminal)?.nextLookAtMilliseconds ?? null,
    shown,
    shownIn: (terminals) => (held.size ? terminals.map(shown) : terminals),
  };
}
