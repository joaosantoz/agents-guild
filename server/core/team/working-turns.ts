import { formatAddress } from "../ports/address.ts";
import type { Session, Terminal } from "../ports/terminals.ts";

type Known = { readonly count: number; readonly id: string | null };

export type WorkingTurns = { readonly changed: () => void; readonly of: (session: Session) => string | null };

const keyOf = ({ address, createdAtMilliseconds }: Session): string => `${formatAddress(address)} ${createdAtMilliseconds}`;

function idAfter(known: Known | undefined, { status, statusChangedAtMilliseconds, turn }: Terminal, now: number): string | null {
  if (status?.state !== "working" && status?.state !== "blocked") return null;
  const isSameCount = known?.count === turn || (status.state === "blocked" && known?.count === turn - 1);
  if (known?.id && isSameCount) return known.id;
  return `${turn}.${statusChangedAtMilliseconds ?? now}`;
}

// The count of hc rises each time the agent leaves "working", also for a question in the middle, and a moment after the state.
// So the name of a turn also has the time when the agent began to work, and a question keeps it. It has to see each change of the list.
export function createWorkingTurns(terminals: () => readonly Terminal[], now: () => number): WorkingTurns {
  let known: ReadonlyMap<string, Known> = new Map();
  return {
    changed: () => {
      known = new Map(terminals().map((terminal) => [keyOf(terminal.session), { count: terminal.turn, id: idAfter(known.get(keyOf(terminal.session)), terminal, now()) }]));
    },
    of: (session) => known.get(keyOf(session))?.id ?? null,
  };
}
