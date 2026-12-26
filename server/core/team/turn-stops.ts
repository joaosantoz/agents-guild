import type { Messages } from "../messages/messages.ts";
import type { SessionStore } from "../ports/sessions.ts";
import type { Terminal } from "../ports/terminals.ts";
import type { TurnStopStore } from "../ports/turn-stops.ts";
import type { BackgroundFollower } from "./background.ts";
import type { Permissions } from "./permissions.ts";
import type { Questions } from "./questions.ts";
import { isSameTerminal } from "./rules.ts";
import type { TeamProgram } from "./sessions.ts";
import type { WorkingTurns } from "./working-turns.ts";

// A second Esc in an agent that already stopped opens a menu, so the same turn gets another key only after this time.
export const pressAgainAfter = 5000;
const readAgainAfter = 100;
const mostReadings = 10;

export type TurnStopped = "pressed" | "unconfirmed" | "ended" | "anotherTurn" | "notOffered" | "notRead" | "notFound";

export type TurnStopsOptions = {
  readonly sessions: Pick<SessionStore, "bot">;
  readonly store: Pick<TurnStopStore, "save">;
  readonly programs: ReadonlyMap<string, { readonly agent: Pick<TeamProgram["agent"], "stopsTurnSafely"> }>;
  readonly terminals: () => readonly Terminal[];
  readonly turns: Pick<WorkingTurns, "of">;
  readonly background: Pick<BackgroundFollower, "stepOf">;
  readonly permissions: Pick<Permissions, "viewOf">;
  readonly questions: Pick<Questions, "viewOf">;
  readonly press: Messages["stopTurn"];
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
};

export type TurnStops = {
  // The turn that the user can stop now, or null.
  readonly offeredTo: (bot: number) => string | null;
  readonly stop: (bot: number, turn: string) => Promise<TurnStopped>;
};

type Moment = { readonly kind: "ended" | "notOffered" | "notFound" } | { readonly kind: "working"; readonly turn: string; readonly session: number; readonly terminal: Terminal };

const isSameMoment = (one: Terminal, other: Terminal): boolean =>
  one.turn === other.turn && one.status?.state === other.status?.state && one.statusChangedAtMilliseconds === other.statusChangedAtMilliseconds;

export function createTurnStops({ sessions, store, programs, terminals, turns, background, permissions, questions, press, now, after }: TurnStopsOptions): TurnStops {
  const asking = new Map<string, Promise<TurnStopped>>();
  // The last key of each bot. A click for another turn doesn't change it.
  const pressed = new Map<number, { readonly turn: string; readonly atMilliseconds: number; readonly outcome: TurnStopped }>();

  function momentOf(id: number): Moment {
    const bot = sessions.bot(id);
    if (!bot) return { kind: "notFound" };
    const { agent, session } = bot;
    if (!programs.get(agent)?.agent.stopsTurnSafely) return { kind: "notOffered" };
    const own = session?.terminal;
    const terminal = own ? terminals().find((listed) => isSameTerminal(listed, own)) : null;
    const turn = terminal ? turns.of(terminal.session) : null;
    if (!session || !terminal || turn === null) return { kind: "ended" };
    if (terminal.status?.state !== "working" || permissions.viewOf(id, session.id, agent, terminal).open || questions.viewOf(id, session.id, agent, terminal).open) return { kind: "notOffered" };
    return background.stepOf(id, session.id).kind === "onlyBackground" ? { kind: "ended" } : { kind: "working", turn, session: session.id, terminal };
  }

  const wait = (milliseconds: number) => new Promise<void>((resolve) => void after(milliseconds, resolve));

  // The list can be older than what hc answers now. The key goes only when both are the same moment of the turn that the page showed.
  async function pressIn(id: number, turn: string, readingsLeft: number): Promise<TurnStopped> {
    const seen = momentOf(id);
    if (seen.kind !== "working") return seen.kind;
    if (seen.turn !== turn) return "anotherTurn";
    const isStill = (read: Terminal): boolean => {
      const present = momentOf(id);
      return present.kind === "working" && present.turn === turn && isSameMoment(read, present.terminal);
    };
    const result = await press(seen.terminal.session, isStill, () => store.save({ bot: id, session: seen.session, askedAtMilliseconds: now() }));
    if (result === "pressed" || result === "unconfirmed") pressed.set(id, { turn, atMilliseconds: now(), outcome: result });
    if (result !== "changed") return result;
    if (readingsLeft <= 1) return "notRead";
    await wait(readAgainAfter);
    return pressIn(id, turn, readingsLeft - 1);
  }

  return {
    offeredTo: (id) => {
      const moment = momentOf(id);
      return moment.kind === "working" ? moment.turn : null;
    },
    stop: (id, turn) => {
      const key = `${id} ${turn}`;
      const present = asking.get(key);
      if (present) return present;
      const last = pressed.get(id);
      if (last?.turn === turn && now() - last.atMilliseconds < pressAgainAfter) return Promise.resolve(last.outcome);
      const outcome = pressIn(id, turn, mostReadings).finally(() => void asking.delete(key));
      asking.set(key, outcome);
      return outcome;
    },
  };
}
