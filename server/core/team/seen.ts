import { whyNoMessageBox } from "../agents/view.ts";
import type { SessionBot } from "../ports/sessions.ts";
import type { Session, Terminal } from "../ports/terminals.ts";
import type { Seen } from "./queue.ts";
import { hasLabelsOf, isSameTerminal } from "./rules.ts";
import type { Sessions, TeamProgram } from "./sessions.ts";

export type SightOptions = {
  readonly team: string;
  readonly live: Pick<Sessions, "stateOf">;
  readonly programs: ReadonlyMap<string, TeamProgram>;
  readonly boxOf: (session: Session) => { readonly wasStopped: boolean; readonly hasTypedText: boolean; readonly uses: number };
  readonly deliversRooms?: boolean;
};

export function seenIn({ team, live, programs, boxOf, deliversRooms = false }: SightOptions, { id, agent, session }: SessionBot, terminal: Terminal | null): Seen | null {
  const program = programs.get(agent);
  if (!program || !terminal || !session?.terminal || !isSameTerminal(terminal, session.terminal)) return null;
  const { wasStopped, hasTypedText } = boxOf(terminal.session);
  return {
    session: session.id,
    isReady: ["ready", "asking"].includes(live.stateOf(id, terminal)?.kind ?? ""),
    wasStopped,
    hasTypedText,
    terminal: hasLabelsOf(terminal, team, session.id) ? whyNoMessageBox({ ...terminal, labels: {} }, true, [program.agent]) : "anotherTerminal",
    status: terminal.status?.state ?? null,
    deliversRooms,
  };
}

const nothingSeen = { hasTypedText: false, terminal: null, status: null } as const;

export function terminalOf({ session }: SessionBot, terminals: readonly Terminal[]): Terminal | null {
  const saved = session?.terminal;
  return (saved && terminals.find((terminal) => isSameTerminal(terminal, saved))) ?? null;
}

export const sightNow = (options: SightOptions, bot: SessionBot, terminals: readonly Terminal[]): Omit<Seen, "session"> =>
  seenIn(options, bot, terminalOf(bot, terminals)) ?? { ...nothingSeen, isReady: Boolean(bot.session?.terminal) };
