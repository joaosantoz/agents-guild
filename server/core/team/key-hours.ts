import { formatAddress } from "../ports/address.ts";
import type { Session } from "../ports/terminals.ts";

export type KeyHoursOptions = {
  readonly save: (session: Session, atMilliseconds: number) => void;
  readonly onError: (error: unknown) => void;
};

export type KeyHours = {
  // `uses` tells a key of the user from what the terminal answers by itself, which changes no use.
  readonly typed: (session: Session, uses: number, atMilliseconds: number) => void;
  readonly lastOf: (session: Session) => number | null;
  readonly save: () => void;
};

type Hour = { readonly session: Session; readonly uses: number; readonly atMilliseconds: number; readonly isSaved: boolean };

const keyOf = ({ address, createdAtMilliseconds }: Session): string => `${formatAddress(address)} ${createdAtMilliseconds}`;

// The hour of the last key in each terminal. A key only changes the memory, because the database can make it wait or refuse it. After a restart, only the database knows the hour.
export function createKeyHours({ save, onError }: KeyHoursOptions): KeyHours {
  const hours = new Map<string, Hour>();
  let isFailing = false;

  return {
    typed: (session, uses, atMilliseconds) => {
      const key = keyOf(session);
      if ((hours.get(key)?.uses ?? 0) === uses) return;
      hours.set(key, { session, uses, atMilliseconds, isSaved: false });
    },
    lastOf: (session) => hours.get(keyOf(session))?.atMilliseconds ?? null,
    save: () => {
      try {
        [...hours].filter(([, { isSaved }]) => !isSaved).forEach(([key, hour]) => {
          save(hour.session, hour.atMilliseconds);
          hours.set(key, { ...hour, isSaved: true });
        });
        isFailing = false;
      } catch (error) {
        if (!isFailing) onError(error);
        isFailing = true;
      }
    },
  };
}
