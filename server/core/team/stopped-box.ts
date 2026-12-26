import { formatAddress } from "../ports/address.ts";
import type { TeamAgent } from "../ports/agent.ts";
import type { Choice, Line } from "../ports/deliveries.ts";
import type { Terminal } from "../ports/terminals.ts";
import { chooseDelivery, type Seen } from "./queue.ts";

// The agent can say that it is idle just before the stopped message comes back to the box. So both readings wait this time.
const settledMilliseconds = 1000;
const longestLate = 10_000;

type Look = { readonly key: string; readonly seen: "nothing" | "empty" | "notEmpty"; readonly nextAtMilliseconds: number };

// "first" and "second" ask for a reading of the screen now.
export type NextLook = { readonly kind: "none" } | { readonly kind: "later"; readonly atMilliseconds: number } | { readonly kind: "first" | "second"; readonly key: string };

const isHeldByStop = ({ session }: Line, { wasStopped }: Seen): boolean => (session?.held ?? (wasStopped ? "stopped" : null)) === "stopped";

// What goes out if the box is empty. Only a message that the user wrote begins a bot again after a Stop, and not the one of the app to go on after a crash.
export function chooseAfterStop(line: Line, seen: Seen, mark: string, now: number): Choice | null {
  if (!isHeldByStop(line, seen) || line.open || !line.session) return null;
  const choice = chooseDelivery({ ...line, session: { ...line.session, held: null } }, { ...seen, wasStopped: false }, mark, now);
  const { author, goesFirst = false } = choice.claimed?.delivery ?? {};
  return author?.kind === "user" && !goesFirst ? { ...choice, releasesBox: true } : null;
}

// A send that was refused has a time for its next try.
function goesAt(line: Line, seen: Seen, now: number): number | null {
  const later = line.waiting.map(({ retries }) => retries.nextAtMilliseconds ?? now).filter((time) => time > now).toSorted((one, other) => one - other);
  return [now, ...later].find((time) => chooseAfterStop(line, seen, "", time)) ?? null;
}

export function provesEmptyBox({ hasEmptyBox, hasOpenMenu }: TeamAgent, screen: string | null): boolean {
  return screen !== null && hasEmptyBox?.(screen) === true && hasOpenMenu?.(screen) !== true;
}

export function createStoppedBoxes(now: () => number) {
  const looks = new Map<number, Look>();

  return {
    next: (bot: number, agent: TeamAgent, terminal: Terminal, line: Line, seen: Seen, uses: number): NextLook => {
      const time = agent.hasEmptyBox && terminal.status?.state === "idle" ? goesAt(line, seen, now()) : null;
      if (time === null || time > now()) {
        looks.delete(bot);
        return time === null ? { kind: "none" } : { kind: "later", atMilliseconds: time };
      }
      const { session, statusChangedAtMilliseconds, turn } = terminal;
      const key = JSON.stringify([seen.session, formatAddress(session.address), session.createdAtMilliseconds, statusChangedAtMilliseconds, turn, uses, line.waiting.at(-1)?.id]);
      const last = looks.get(bot);
      const idleFor = Math.max(0, now() - (statusChangedAtMilliseconds ?? now()));
      const known: Look = last?.key === key ? last : { key, seen: "nothing", nextAtMilliseconds: now() + Math.max(0, settledMilliseconds - idleFor) };
      looks.set(bot, known);
      if (known.seen === "notEmpty") return { kind: "none" };
      if (now() < known.nextAtMilliseconds) return { kind: "later", atMilliseconds: known.nextAtMilliseconds };
      return { kind: known.seen === "empty" && now() - known.nextAtMilliseconds <= longestLate ? "second" : "first", key };
    },
    // The time of the second reading, or null when the user has to look.
    saw: (bot: number, key: string, wasEmpty: boolean): number | null => {
      const nextAtMilliseconds = now() + settledMilliseconds;
      looks.set(bot, { key, seen: wasEmpty ? "empty" : "notEmpty", nextAtMilliseconds });
      return wasEmpty ? nextAtMilliseconds : null;
    },
    forget: (bot: number) => void looks.delete(bot),
  };
}
