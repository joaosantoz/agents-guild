import type { AwayStore, EndedRun, Piece, PieceOwner, Presence } from "../ports/away.ts";
import type { SavedTroubles } from "../ports/inbox.ts";
import { inOneLine } from "../ports/one-line.ts";
import type { LimitOfAgent } from "./team-queue.ts";

export const shortestAbsence = 60 * 60_000;
export const shortestStill = 60 * 60_000;
export const longestPause = 5 * 60_000;

type Card = Pick<EndedRun, "project" | "number" | "title" | "text" | "atMilliseconds">;
type Failure = Card & { readonly kind: Exclude<EndedRun["kind"], "done">; readonly endedLaterAtMilliseconds: number | null };
type Off = Pick<SavedTroubles["off"][number], "bot" | "reason" | "sinceMilliseconds">;
type Limit = Pick<LimitOfAgent, "bots" | "sinceMilliseconds" | "untilMilliseconds" | "hasEnded">;
type Stop =
  | { readonly kind: "off"; readonly sinceMilliseconds: number; readonly reason: Off["reason"] }
  | { readonly kind: "limit"; readonly sinceMilliseconds: number; readonly untilMilliseconds: number | null }
  | { readonly kind: "nothingToDo"; readonly sinceMilliseconds: number };
type Bot = { readonly bot: number; readonly pieces: readonly Piece[]; readonly ended: readonly Card[]; readonly failed: readonly Failure[]; readonly stop: Stop | null };

export type AwaySeen = {
  readonly absence: { readonly beganAtMilliseconds: number; readonly endedAtMilliseconds: number | null } | null;
  readonly known: readonly Piece[];
  readonly bots: readonly Bot[];
  readonly withoutWork: readonly number[];
};

export function afterAction(before: Presence | null, now: number): Presence {
  if (!before) return { lastActionAtMilliseconds: now, absence: null };
  const { lastActionAtMilliseconds: last, absence } = before;
  return { lastActionAtMilliseconds: now, absence: now - last >= shortestAbsence ? { beganAtMilliseconds: last, endedAtMilliseconds: now } : absence };
}

export function absenceNow(presence: Presence | null, now: number): AwaySeen["absence"] {
  if (!presence) return null;
  const { lastActionAtMilliseconds: last, absence } = presence;
  return now - last >= shortestAbsence ? { beganAtMilliseconds: last, endedAtMilliseconds: null } : absence;
}

const within = (piece: Piece, from: number, to: number): Piece => ({ beganAtMilliseconds: Math.max(piece.beganAtMilliseconds, from), endedAtMilliseconds: Math.min(piece.endedAtMilliseconds, to) });

// Two turns with a short pause are one piece, but only when the server saw the pause. Many days have thousands of pieces, so each one is looked at once.
export function joinedPieces(pieces: readonly Piece[], known: readonly Piece[]): readonly Piece[] {
  const wasSeen = (from: number, to: number) => known.some(({ beganAtMilliseconds, endedAtMilliseconds }) => beganAtMilliseconds <= from && endedAtMilliseconds >= to);
  const joined: Piece[] = [];
  for (const piece of pieces.toSorted((one, other) => one.beganAtMilliseconds - other.beganAtMilliseconds)) {
    const last = joined.at(-1);
    const isNear = last && piece.beganAtMilliseconds - last.endedAtMilliseconds < longestPause && wasSeen(last.endedAtMilliseconds, piece.beganAtMilliseconds);
    if (isNear) joined.pop();
    joined.push(isNear ? { ...last, endedAtMilliseconds: Math.max(last.endedAtMilliseconds, piece.endedAtMilliseconds) } : piece);
  }
  return joined;
}

export function firstSentence(text: string | null): string | null {
  const line = inOneLine(text ?? "");
  return line ? (/^.*?[.!?](?=\s)/u.exec(line)?.[0] ?? line) : null;
}

const cardOf = ({ project, number, title, text, atMilliseconds }: EndedRun): Card => ({ project, number, title, text: firstSentence(text), atMilliseconds });

// A card that ended twice in the night is one card, with its last result.
const lastOfEach = (runs: readonly EndedRun[]): readonly EndedRun[] => [...new Map(runs.map((run) => [run.card, run])).values()];

const hasWork = ({ pieces, ended, failed, stop }: Bot): boolean => pieces.length + ended.length + failed.length > 0 || stop !== null;

function rankOf({ stop, failed }: Bot): number {
  if (stop) return 0;
  return failed.length ? 1 : 2;
}

const inOrder = (one: Bot, other: Bot): number => rankOf(one) - rankOf(other) || other.ended.length - one.ended.length || one.bot - other.bot;

export type AwayOptions = {
  readonly store: AwayStore;
  readonly off: () => readonly Off[];
  readonly limits: () => readonly Limit[];
  readonly now: () => number;
};

export type Away = { readonly act: () => number | null; readonly read: () => AwaySeen };

export function createAway({ store, off, limits, now }: AwayOptions): Away {
  function stopOf(bot: number, from: number, to: number, pieces: ReadonlyMap<PieceOwner, readonly Piece[]>, isOff: readonly Off[], limited: readonly Limit[]): Stop | null {
    const isIn = ({ sinceMilliseconds }: { readonly sinceMilliseconds: number }) => sinceMilliseconds >= from && sinceMilliseconds <= to;
    const turnedOff = isOff.find((one) => one.bot === bot);
    if (turnedOff) return isIn(turnedOff) ? { kind: "off", sinceMilliseconds: turnedOff.sinceMilliseconds, reason: turnedOff.reason } : null;
    const limit = limited.find(({ bots, hasEnded }) => !hasEnded && bots.includes(bot));
    if (limit) return isIn(limit) ? { kind: "limit", sinceMilliseconds: limit.sinceMilliseconds, untilMilliseconds: limit.untilMilliseconds } : null;
    const last = pieces.get(bot)?.at(-1)?.endedAtMilliseconds;
    if (last === undefined || to - last < shortestStill) return null;
    const othersWorked = [...pieces].some(([other, its]) => other !== null && other !== bot && (its.at(-1)?.endedAtMilliseconds ?? 0) - last >= shortestStill);
    return othersWorked && !store.hadWork(bot, to) ? { kind: "nothingToDo", sinceMilliseconds: last } : null;
  }

  return {
    act: () => store.savePresence((before) => afterAction(before, now())).absence?.endedAtMilliseconds ?? null,
    read: () => {
      const absence = absenceNow(store.presence(), now());
      if (!absence) return { absence, known: [], bots: [], withoutWork: [] };
      const [from, to] = [absence.beganAtMilliseconds, absence.endedAtMilliseconds ?? now()];
      const saved = Map.groupBy(store.pieces(from, to), ({ bot }) => bot);
      const known = (saved.get(null) ?? []).map((piece) => within(piece, from, to));
      const pieces = new Map([...saved].map(([bot, its]) => [bot, bot === null ? known : joinedPieces(its.map((piece) => within(piece, from, to)), known)]));
      const runs = Map.groupBy(store.runs(from, to), ({ bot }) => bot);
      const [isOff, limited, present, archived] = [off(), limits(), store.bots(to), store.archived()];
      const bots = present.map((bot): Bot => {
        const own = runs.get(bot) ?? [];
        return {
          bot,
          pieces: pieces.get(bot) ?? [],
          ended: lastOfEach(own.filter(({ kind }) => kind === "done")).map(cardOf),
          failed: own.flatMap((run) => (run.kind === "done" ? [] : [{ ...cardOf(run), kind: run.kind, endedLaterAtMilliseconds: run.endedLaterAtMilliseconds }])),
          stop: archived.has(bot) ? null : stopOf(bot, from, to, pieces, isOff, limited),
        };
      });
      return { absence, known, bots: bots.filter(hasWork).toSorted(inOrder), withoutWork: bots.filter((bot) => !hasWork(bot) && !archived.has(bot.bot)).map(({ bot }) => bot) };
    },
  };
}
