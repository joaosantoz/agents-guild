import { inputKindOf } from "../messages/keys.ts";
import { formatAddress } from "../ports/address.ts";
import type { UseOfTerminal, Visit } from "../ports/send-records.ts";
import type { Session } from "../ports/terminals.ts";

export type PageUse = {
  readonly attached: (session: Session) => { readonly resized: () => void; readonly left: () => void };
  readonly typed: (session: Session, keys: string) => void;
  readonly of: (session: Session) => UseOfTerminal;
};

const mostTerminals = 200;
const mostTimes = 20;
const unused: UseOfTerminal = { visits: [], resizedAtMilliseconds: [], inputs: {} };
const keyOf = ({ address, createdAtMilliseconds }: Session) => `${formatAddress(address)} ${createdAtMilliseconds}`;

// It keeps when the page was used and in which way, and never what was typed.
export function createPageUse(now: () => number): PageUse {
  const uses = new Map<string, UseOfTerminal>();
  const of = (session: Session) => uses.get(keyOf(session)) ?? unused;

  function change(session: Session, next: (use: UseOfTerminal) => Partial<UseOfTerminal>): void {
    const use = { ...of(session), ...next(of(session)) };
    uses.delete(keyOf(session));
    uses.set(keyOf(session), use);
    if (uses.size > mostTerminals) uses.delete(uses.keys().next().value ?? "");
  }

  return {
    of,
    typed: (session, keys) => {
      const kind = inputKindOf(keys);
      const at = now();
      change(session, ({ inputs }) => ({ inputs: { ...inputs, [kind]: { count: (inputs[kind]?.count ?? 0) + 1, firstAtMilliseconds: inputs[kind]?.firstAtMilliseconds ?? at, lastAtMilliseconds: at } } }));
    },
    attached: (session) => {
      const visit: Visit = { attachedAtMilliseconds: now(), leftAtMilliseconds: null };
      let present = visit;
      change(session, ({ visits }) => ({ visits: [...visits, visit].slice(-mostTimes) }));
      return {
        resized: () => change(session, ({ resizedAtMilliseconds }) => ({ resizedAtMilliseconds: [...resizedAtMilliseconds, now()].slice(-mostTimes) })),
        left: () => {
          if (present.leftAtMilliseconds !== null) return;
          present = { ...visit, leftAtMilliseconds: now() };
          change(session, ({ visits }) => ({ visits: visits.map((known) => (known === visit ? present : known)) }));
        },
      };
    },
  };
}
