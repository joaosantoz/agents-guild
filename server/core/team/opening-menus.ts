import type { Session, Terminal } from "../ports/terminals.ts";
import { isSameTerminal } from "./rules.ts";
import { hasStopped } from "./turn-end.ts";

const lookAgain = 5000;
const readAgain = 1000;
const longestUnread = 10_000;
const canAnswer = (keys: string): boolean => ["\r", "\u001b"].includes(keys) || /^\d$/.test(keys);

// "notEmpty": the agent asks for a look before each message, and its message box isn't seen empty.
export type SeenScreen = "menu" | "notEmpty" | "unread" | "clear";

export const boxNotEmpty = "message box not empty";

type Held = { readonly terminal: Session; readonly isMenu: boolean; readonly blockedKind: string | null; readonly isAnswered: boolean; readonly sinceMilliseconds: number; readonly nextLookAtMilliseconds: number };

// The bots whose first message waits, because a menu may be open in a conversation that opened again.
export type OpeningMenus = {
  readonly saw: (bot: number, terminal: Session, seen: SeenScreen) => void;
  // Null for a terminal whose first message isn't held.
  readonly nextLook: (bot: number, terminal: Session | null) => number | null;
  // After a key that can close the menu, the next ones can already be text in the box.
  readonly typed: (terminal: Session, keys: string) => void;
  // hc repeats what the agent says, which can be "idle" with a menu open.
  readonly shown: (terminal: Terminal) => Terminal;
  readonly shownIn: (terminals: readonly Terminal[]) => readonly Terminal[];
};

export function seenOn(screen: string | null, hasOpenMenu: (screen: string) => boolean): Exclude<SeenScreen, "notEmpty"> {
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

  const needsUser = ({ isMenu, sinceMilliseconds }: Pick<Held, "isMenu" | "sinceMilliseconds">) => isMenu || now() - sinceMilliseconds >= longestUnread;

  function shown(terminal: Terminal): Terminal {
    const known = [...held.values()].find((one) => isSameTerminal(terminal, one.terminal));
    if (!known || known.isAnswered || !terminal.isLive || !terminal.status || !hasStopped(terminal.status.state) || !needsUser(known)) return terminal;
    return { ...terminal, status: { ...terminal.status, state: "blocked", blockedKind: known.blockedKind, message: null } };
  }

  return {
    saw: (bot, terminal, seen) => {
      if (seen === "clear") return void held.delete(bot);
      const sinceMilliseconds = heldAt(bot, terminal)?.sinceMilliseconds ?? now();
      const next = { terminal, isMenu: seen !== "unread", blockedKind: seen === "notEmpty" ? boxNotEmpty : null, isAnswered: false, sinceMilliseconds };
      held.set(bot, { ...next, nextLookAtMilliseconds: now() + (needsUser(next) ? lookAgain : readAgain) });
    },
    nextLook: (bot, terminal) => heldAt(bot, terminal)?.nextLookAtMilliseconds ?? null,
    typed: (terminal, keys) => {
      const found = [...held].find(([bot]) => heldAt(bot, terminal));
      if (found && canAnswer(keys)) held.set(found[0], { ...found[1], isAnswered: true });
    },
    shown,
    shownIn: (terminals) => (held.size ? terminals.map(shown) : terminals),
  };
}
