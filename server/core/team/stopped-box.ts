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
  const free = withoutStop(line, seen);
  const choice = chooseDelivery(free.line, free.seen, mark, now);
  const { author, goesFirst = false } = choice.claimed?.delivery ?? {};
  return author?.kind === "user" && !goesFirst ? { ...choice, releasesBox: true } : null;
}

// A send that was refused has a time for its next try.
function goesAt(line: Line, seen: Seen, now: number): number | null {
  const later = line.waiting.map(({ retries }) => retries.nextAtMilliseconds ?? now).filter((time) => time > now).toSorted((one, other) => one - other);
  return [now, ...later].find((time) => chooseAfterStop(line, seen, "", time)) ?? null;
}

// What the line and the bot are when nothing of a Stop holds them. A box held by a Stop also holds a change of model that waits, so that change doesn't hold the message that releases the box.
export function withoutStop<Sight extends Omit<Seen, "session">>(line: Line, seen: Sight): { readonly line: Line; readonly seen: Sight } {
  const modelChange = line.modelChange?.kind === "waiting" ? null : line.modelChange;
  return { line: { ...line, modelChange, session: line.session && { ...line.session, held: null } }, seen: { ...seen, wasStopped: false } };
}

// If the next message waits only for a reading of the box: "afterTurn" when the stopped turn didn't end yet, and "now" when the reading can be done.
export function boxReadingOf({ hasEmptyBox }: TeamAgent, line: Line, seen: Omit<Seen, "session">, now: number): "afterTurn" | "now" | null {
  const isTurnOpen = line.open?.state === "sending" || line.open?.state === "arrived";
  if (!hasEmptyBox || !line.session || (line.open && !isTurnOpen) || (seen.status !== "idle" && seen.status !== "working")) return null;
  if (!chooseAfterStop({ ...line, open: null }, { ...seen, session: line.session.id, status: "idle" }, "", now)) return null;
  return seen.status === "working" ? "afterTurn" : "now";
}

const momentOf = ({ session, statusChangedAtMilliseconds, turn }: Terminal) => JSON.stringify([formatAddress(session.address), session.createdAtMilliseconds, statusChangedAtMilliseconds, turn]);

export function provesEmptyBox({ hasEmptyBox, hasOpenMenu }: TeamAgent, screen: string | null): boolean {
  return screen !== null && hasEmptyBox?.(screen) === true && hasOpenMenu?.(screen) !== true;
}

export function createStoppedBoxes(now: () => number) {
  const looks = new Map<number, Look>();
  const askedUser = new Map<number, string>();

  return {
    next: (bot: number, agent: TeamAgent, terminal: Terminal, line: Line, seen: Seen, uses: number): NextLook => {
      const time = agent.hasEmptyBox && terminal.status?.state === "idle" ? goesAt(line, seen, now()) : null;
      if (time === null || time > now()) {
        looks.delete(bot);
        return time === null ? { kind: "none" } : { kind: "later", atMilliseconds: time };
      }
      const { statusChangedAtMilliseconds } = terminal;
      const key = JSON.stringify([seen.session, momentOf(terminal), uses, line.waiting.at(-1)?.id]);
      const last = looks.get(bot);
      const idleFor = Math.max(0, now() - (statusChangedAtMilliseconds ?? now()));
      const known: Look = last?.key === key ? last : { key, seen: "nothing", nextAtMilliseconds: now() + Math.max(0, settledMilliseconds - idleFor) };
      looks.set(bot, known);
      if (known.seen === "notEmpty") return { kind: "none" };
      if (now() < known.nextAtMilliseconds) return { kind: "later", atMilliseconds: known.nextAtMilliseconds };
      return { kind: known.seen === "empty" && now() - known.nextAtMilliseconds <= longestLate ? "second" : "first", key };
    },
    // The time of the second reading, or null when the user has to look.
    saw: (bot: number, terminal: Terminal, key: string, wasEmpty: boolean): number | null => {
      if (!wasEmpty) askedUser.set(bot, momentOf(terminal));
      const nextAtMilliseconds = now() + settledMilliseconds;
      looks.set(bot, { key, seen: wasEmpty ? "empty" : "notEmpty", nextAtMilliseconds });
      return wasEmpty ? nextAtMilliseconds : null;
    },
    // A later reading of the same stopped agent, for another message or after a key, doesn't take the notice back.
    asksUser: (bot: number, terminal: Terminal): boolean => askedUser.get(bot) === momentOf(terminal),
    forget: (bot: number) => void looks.delete(bot),
  };
}
