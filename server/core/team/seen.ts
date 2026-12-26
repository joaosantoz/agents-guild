import { boxNotEmpty } from "./opening-menus.ts";
import { whyNoMessageBox } from "../agents/view.ts";
import type { SessionBot } from "../ports/sessions.ts";
import type { Session, Terminal } from "../ports/terminals.ts";
import type { BackgroundView } from "./background.ts";
import type { Seen } from "./queue.ts";
import type { RoomClock } from "./room-turns.ts";
import { hasLabelsOf, isSameTerminal, stoppedSinceOf } from "./rules.ts";
import type { Sessions, TeamProgram } from "./sessions.ts";

export type SightOptions = {
  readonly team: string;
  readonly live: Pick<Sessions, "stateOf">;
  readonly programs: ReadonlyMap<string, TeamProgram>;
  readonly boxOf: (session: Session) => { readonly wasStopped: boolean; readonly hasTypedText: boolean; readonly uses: number };
  readonly isAtRest?: (bot: number, session: number) => boolean;
  readonly awakeSince?: () => number;
  readonly backgroundOf?: (bot: number, session: number, stoppedSince: number | null) => BackgroundView;
  readonly rooms?: () => Pick<RoomClock, "isConnected" | "workOf">;
};

export function seenIn({ team, live, programs, boxOf, isAtRest, rooms, awakeSince, backgroundOf }: SightOptions, { id, agent, session }: SessionBot, terminal: Terminal | null): Seen | null {
  const program = programs.get(agent);
  if (!program || !terminal || !session?.terminal || !isSameTerminal(terminal, session.terminal)) return null;
  const { wasStopped, hasTypedText } = boxOf(terminal.session);
  const status = terminal.status?.state ?? null;
  const hasOnlyBackground = status === "working" && isAtRest?.(id, session.id) === true;
  const stoppedSince = stoppedSinceOf(terminal);
  return {
    session: session.id,
    isReady: hasOnlyBackground || ["ready", "asking"].includes(live.stateOf(id, terminal)?.kind ?? ""),
    wasStopped,
    hasTypedText: hasTypedText || terminal.status?.blockedKind === boxNotEmpty,
    terminal: hasLabelsOf(terminal, team, session.id) ? whyNoMessageBox({ ...terminal, labels: {} }, true, [program.agent]) : "anotherTerminal",
    status: hasOnlyBackground ? "done" : status,
    ...(awakeSince && { awakeSinceMilliseconds: awakeSince() }),
    ...rooms?.(),
    stoppedSinceMilliseconds: stoppedSince,
    ...(backgroundOf && { background: backgroundOf(id, session.id, stoppedSince) }),
  };
}

// A question in the middle of a turn is still that turn.
export function isInTurn({ isAtRest }: Pick<SightOptions, "isAtRest">, bot: SessionBot, terminals: readonly Terminal[]): boolean {
  const status = terminalOf(bot, terminals)?.status?.state;
  return status === "blocked" || (status === "working" && !(bot.session && isAtRest?.(bot.id, bot.session.id)));
}

const nothingSeen = { hasTypedText: false, terminal: null, status: null } as const;

export function terminalOf({ session }: SessionBot, terminals: readonly Terminal[]): Terminal | null {
  const saved = session?.terminal;
  return (saved && terminals.find((terminal) => isSameTerminal(terminal, saved))) ?? null;
}

export const sightNow = (options: SightOptions, bot: SessionBot, terminals: readonly Terminal[]): Omit<Seen, "session"> =>
  seenIn(options, bot, terminalOf(bot, terminals)) ?? { ...nothingSeen, isReady: Boolean(bot.session?.terminal), ...(options.awakeSince && { awakeSinceMilliseconds: options.awakeSince() }) };
