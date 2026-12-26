import type { Delivery, Line, LongWait, LongWaitChanges, QueueStore } from "../ports/deliveries.ts";
import type { SessionStore } from "../ports/sessions.ts";
import type { Terminal } from "../ports/terminals.ts";
import { isWaitingToTryAgain } from "./delivery.ts";
import type { Obstacle } from "./obstacles.ts";
import { whatHolds } from "./queue.ts";
import { sightNow, type SightOptions } from "./seen.ts";
import { endedText, longestWait, waitText } from "./wait-text.ts";

export const lookEvery = 60 * 1000;
const longestReading = 12_000;

type Seen = ReturnType<typeof sightNow>;
type Stuck = { readonly why: string };

const normal: readonly Obstacle["kind"][] = ["paused", "botOff", "working", "limitOfPair", "waitsTurn", "limit", "modelChange"];

function whyStuckInTurn(open: Delivery | null, status: Seen["status"], hasEnded: boolean): Stuck | null {
  if (open?.state === "unconfirmed") return { why: "it has a message in doubt, and the user has to look at it" };
  if (open && isWaitingToTryAgain(open)) return null;
  if (status === "working") return hasEnded ? { why: endedText } : null;
  return { why: waitText({ kind: status === "blocked" ? "questionOpen" : "inAnotherTurn" }) };
}

export function whyStuck(obstacle: Obstacle | null, { open }: Pick<Line, "open">, { status }: Pick<Seen, "status">, hasEnded = false): Stuck | null {
  if (!obstacle) return { why: "the app sees nothing that holds it" };
  if (obstacle.kind === "working" && hasEnded) return { why: endedText };
  if (normal.includes(obstacle.kind)) return null;
  if (obstacle.kind === "inAnotherTurn") return whyStuckInTurn(open, status, hasEnded);
  if (obstacle.kind === "tooEarly") return { why: "its terminal refuses the message, and the app goes on trying" };
  return { why: waitText(obstacle) };
}

function timeOf(milliseconds: number): string {
  const date = new Date(milliseconds);
  const [month, day, hour, minute] = [date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes()].map((part) => String(part).padStart(2, "0"));
  return `${date.getFullYear()}-${month}-${day} ${hour}:${minute}`;
}

export function textOfLongWait({ messages, to, why, sinceMilliseconds }: { readonly messages: readonly number[]; readonly to: string; readonly why: string; readonly sinceMilliseconds: number }): string {
  const [first, ...others] = messages;
  const what = others.length ? `Your message ${first} to ${to} and ${others.length} more are` : `Your message ${first} to ${to} is`;
  const it = others.length ? "them" : "it";
  return `${what} still in the queue, stopped since ${timeOf(sinceMilliseconds)}. Reason: ${why}. The app sends ${it} by itself when it can, so don't write ${it} again. If you can, go on with something else.`;
}

type Look = { readonly to: string; readonly line: Line; readonly seen: Seen; readonly hasEnded: boolean; readonly known: readonly LongWait[]; readonly canTell: boolean; readonly now: number };

export function afterLook({ to, line, seen, hasEnded, known, canTell, now }: Look): LongWaitChanges {
  const holds = whatHolds(line, seen, now);
  const waits = line.waiting.flatMap((delivery) => {
    const saved = known.find((wait) => wait.delivery === delivery.id);
    const stuck = whyStuck(holds(delivery), line, seen, hasEnded);
    return saved ? [{ delivery, saved, stuck, sinceMilliseconds: stuck && (saved.sinceMilliseconds ?? now) }] : [];
  });
  const wasTold = new Set(known.filter(({ isTold }) => isTold).map(({ author }) => author));
  const late = waits.flatMap(({ delivery: { id, author }, saved: { message, isTold }, stuck, sinceMilliseconds }) =>
    canTell && stuck && sinceMilliseconds !== null && now - sinceMilliseconds >= longestWait && author.kind === "bot" && !isTold && !wasTold.has(author.bot) ? [{ delivery: id, message, author: author.bot, why: stuck.why, sinceMilliseconds }] : []);
  return {
    since: waits.filter(({ saved, sinceMilliseconds }) => saved.sinceMilliseconds !== sinceMilliseconds).map(({ delivery: { id }, sinceMilliseconds }) => ({ delivery: id, sinceMilliseconds })),
    notices: [...Map.groupBy(late, ({ author }) => author)].flatMap(([bot, [first, ...others]]) => {
      if (!first) return [];
      const all = [first, ...others];
      const sinceMilliseconds = Math.min(...all.map((wait) => wait.sinceMilliseconds));
      return [{ bot, deliveries: all.map(({ delivery }) => delivery), text: textOfLongWait({ messages: all.map(({ message }) => message), to, why: first.why, sinceMilliseconds }) }];
    }),
  };
}

const isLate = (sinceMilliseconds: number | null, now: number): boolean => sinceMilliseconds !== null && now - sinceMilliseconds >= longestWait;

export function hasCrossedLimit(known: readonly LongWait[], { since }: Pick<LongWaitChanges, "since">, lastLook: number, now: number): boolean {
  const changed = new Map(since.map(({ delivery, sinceMilliseconds }) => [delivery, sinceMilliseconds]));
  return known.some(({ delivery, sinceMilliseconds }) => isLate(sinceMilliseconds, lastLook) !== isLate(changed.has(delivery) ? changed.get(delivery) ?? null : sinceMilliseconds, now));
}

export type LongWaitsOptions = {
  readonly sight: SightOptions;
  readonly sessions: Pick<SessionStore, "bot">;
  readonly queue: Pick<QueueStore, "busy" | "line" | "longWaits" | "saveLongWaits">;
  readonly terminals: () => readonly Terminal[];
  readonly isConnected: () => boolean;
  readonly hasEnded: (bot: number) => Promise<boolean>;
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onTold: () => void;
  readonly onLate: () => void;
  readonly onError: (error: unknown) => void;
};

export type LongWaits = { readonly hasEnded: (bot: number) => boolean; readonly stop: () => void };

export function followLongWaits({ sight, sessions, queue, terminals, isConnected, hasEnded, now, after, onTold, onLate, onError }: LongWaitsOptions): LongWaits {
  let ended: ReadonlySet<number> = new Set();
  let isStopped = false;
  let lastLook = -Infinity;
  let cancel: (() => void) | null = null;

  function lookAt(id: number, canTell: boolean, previous: number): boolean {
    const bot = sessions.bot(id);
    const known = queue.longWaits(id);
    if (!bot || !known.length) return false;
    const changes = afterLook({ to: bot.name, line: queue.line(id, now()), seen: sightNow(sight, bot, terminals()), hasEnded: ended.has(id), known, canTell, now: now() });
    if (changes.since.length || changes.notices.length) queue.saveLongWaits(changes, now());
    if (hasCrossedLimit(known, changes, previous, now())) onLate();
    return changes.notices.length > 0;
  }

  function tryLookAt(id: number, canTell: boolean, previous: number): boolean {
    try {
      return lookAt(id, canTell, previous);
    } catch (error) {
      onError(error);
      return false;
    }
  }

  // An answer that takes too long counts as not known, so one bot can't stop the notices of the others.
  function hasEndedInTime(id: number): Promise<boolean> {
    const { promise, resolve } = Promise.withResolvers<boolean>();
    const cancelLimit = after(longestReading, () => resolve(false));
    return Promise.race([hasEnded(id), promise]).finally(cancelLimit);
  }

  async function endedOf(id: number): Promise<readonly number[]> {
    try {
      const bot = sessions.bot(id);
      const mayHaveEnded = bot && queue.longWaits(id).length > 0 && sightNow(sight, bot, terminals()).status === "working";
      return mayHaveEnded && (await hasEndedInTime(id)) ? [id] : [];
    } catch (error) {
      onError(error);
      return [];
    }
  }

  async function lookAtAll(): Promise<void> {
    if (!isConnected()) return;
    ended = new Set((await Promise.all(queue.busy().map(endedOf))).flat());
    if (isStopped || !isConnected()) return;
    const previous = lastLook;
    const canTell = now() - lastLook < 2 * lookEvery;
    lastLook = now();
    if (queue.busy().map((bot) => tryLookAt(bot, canTell, previous)).includes(true)) onTold();
  }

  function look(): void {
    cancel = after(lookEvery, look);
    lookAtAll().catch(onError);
  }

  cancel = after(lookEvery, look);
  return {
    hasEnded: (bot) => ended.has(bot),
    stop: () => {
      isStopped = true;
      cancel?.();
    },
  };
}
