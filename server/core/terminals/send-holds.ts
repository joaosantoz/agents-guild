import { formatAddress } from "../ports/address.ts";
import type { Session, Terminals } from "../ports/terminals.ts";

// A little above the limit of the command, for an answer that never comes.
export const longestHold = 12_000;

export type SendHolds = {
  readonly isSending: (session: Session) => boolean;
  readonly around: (send: Terminals["send"]) => Terminals["send"];
};

const keyOf = ({ address, createdAtMilliseconds }: Session) => `${formatAddress(address)} ${createdAtMilliseconds}`;

// hc waits for quiet before it pastes, and the movement of the mouse counts as use. Here is which terminals have a send that still runs.
export function createSendHolds(after: (milliseconds: number, run: () => void) => () => void): SendHolds {
  const holds = new Set<{ readonly key: string }>();
  return {
    isSending: (session) => [...holds].some(({ key }) => key === keyOf(session)),
    around: (send) => async (address, text, options) => {
      const hold = { key: keyOf({ address, createdAtMilliseconds: options.createdAtMilliseconds }) };
      holds.add(hold);
      const cancel = after(longestHold, () => void holds.delete(hold));
      try {
        return await send(address, text, options);
      } finally {
        cancel();
        holds.delete(hold);
      }
    },
  };
}
