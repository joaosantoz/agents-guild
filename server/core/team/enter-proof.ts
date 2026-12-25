import { formatAddress } from "../ports/address.ts";
import { marksIn } from "../ports/conversations.ts";
import type { SessionStore } from "../ports/sessions.ts";
import type { Session } from "../ports/terminals.ts";
import type { BackgroundFollower } from "./background.ts";

const readEvery = 1000;
const mostReadings = 10;

export type EnterProofOptions = {
  readonly sessions: Pick<SessionStore, "bots" | "bot">;
  readonly background: Pick<BackgroundFollower, "isAtRest" | "receivedAfter">;
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
};

export type EnterProof = (session: Session) => (() => Promise<boolean>) | null;

const isTyped = (text: string): boolean => !marksIn(text).length;

export function createEnterProof({ sessions, background, now, after }: EnterProofOptions): EnterProof {
  function botAt({ address, createdAtMilliseconds }: Session) {
    return sessions.bots().map(sessions.bot).find((bot) => {
      const known = bot?.session?.terminal;
      return known && formatAddress(known.address) === formatAddress(address) && known.createdAtMilliseconds === createdAtMilliseconds;
    });
  }

  return (terminal) => {
    const bot = botAt(terminal);
    if (!bot?.session || !background.isAtRest(bot.id, bot.session.id)) return null;
    const { id, session } = bot;
    const enteredAt = now();
    const isProved = async (readings = mostReadings): Promise<boolean> => {
      if (readings === 0) return false;
      await new Promise<void>((resolve) => void after(readEvery, resolve));
      const received = await background.receivedAfter(id, session.id, enteredAt);
      return received.some(isTyped) || isProved(readings - 1);
    };
    return isProved;
  };
}
