import type { AwayBot, AwayCard, AwayFailure, AwayStop, AwayView, Piece } from "../../contract/away.ts";
import type { InboxView } from "../../contract/inbox.ts";
import type { TeamView } from "../../contract/team.ts";
import { keyOf, type Place, type ShownLine } from "../inbox/lines.ts";
import { asksUser } from "../inbox/waits.ts";
import { backText } from "../reminders/text.ts";
import { durationText, hoursOf, type Hour, listText } from "./text.ts";

const minute = 60_000;
const day = 24 * 60 * minute;
// The server looks again after a minute, so a shorter hole is only a restart.
const shortestGap = 2 * minute;
const closestMarks = 16;

export type Waiting = { readonly bot: number; readonly sinceMilliseconds: number; readonly text: string; readonly place: Place | null };
export type Mark = { readonly kind: "asks" | "failed" | "ended"; readonly at: number };
export type Part = { readonly text: string; readonly isStrong: boolean };
export type NightLine = { readonly key: string; readonly mark: "asks" | "problem" | null; readonly title: string; readonly details: string; readonly when: string; readonly place: Place | null };
export type NightRow = { readonly bot: number; readonly name: string; readonly pieces: readonly { readonly from: number; readonly to: number }[]; readonly marks: readonly Mark[]; readonly parts: readonly Part[]; readonly lines: readonly NightLine[] };
export type Night = {
  readonly title: string;
  readonly hours: readonly string[];
  readonly gaps: readonly { readonly from: number; readonly to: number }[];
  readonly unknown: string | null;
  readonly rows: readonly NightRow[];
  readonly idle: readonly string[];
  // What is said when no bot did anything.
  readonly empty: readonly string[];
};

const countText = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

export function waitingOf(inbox: InboxView, shown: readonly ShownLine[]): readonly Waiting[] {
  const lines = new Map(shown.map((line) => [line.key, line]));
  return inbox.lines.filter(asksUser).flatMap((line) => {
    const own = lines.get(keyOf(line));
    return own ? [{ bot: line.bot, sinceMilliseconds: line.sinceMilliseconds, text: own.text ?? own.state, place: own.place }] : [];
  });
}

// Who waits for the user comes first, and the others stay in the order of the server.
export function orderOf({ bots }: AwayView, waiting: readonly Waiting[]): readonly number[] {
  const asking = new Set(waiting.map(({ bot }) => bot));
  return bots.map(({ bot }) => bot).toSorted((one, other) => Number(asking.has(other)) - Number(asking.has(one)));
}

function gapsOf(known: readonly Piece[], from: number, to: number): readonly Piece[] {
  const edges = [from, ...known.toSorted((one, other) => one.beganAtMilliseconds - other.beganAtMilliseconds).flatMap(({ beganAtMilliseconds, endedAtMilliseconds }) => [beganAtMilliseconds, endedAtMilliseconds]), to];
  return edges.flatMap((beganAtMilliseconds, index) => {
    const endedAtMilliseconds = edges[index + 1];
    return index % 2 === 0 && endedAtMilliseconds !== undefined && endedAtMilliseconds - beganAtMilliseconds >= shortestGap ? [{ beganAtMilliseconds, endedAtMilliseconds }] : [];
  });
}

const mostGaps = 3;
function unknownText(gaps: readonly Piece[], from: number, to: number, hour: Hour): string | null {
  if (!gaps.length) return null;
  const said = gaps.slice(0, mostGaps).map(({ beganAtMilliseconds: began, endedAtMilliseconds: ended }) => {
    if (began === from) return ended === to ? `since ${hour(from)}` : `before ${hour(ended)}`;
    return ended === to ? `after ${hour(began)}` : `from ${hour(began)} to ${hour(ended)}`;
  });
  const more = gaps.length - said.length;
  return `It isn't known what happened ${listText([...said, ...(more ? [countText(more, "more time", "more times")] : [])])}.`;
}

const ways: Readonly<Record<AwayFailure["kind"], string>> = { failed: "It failed.", notFinished: "Not finished.", interrupted: "Interrupted.", cameBack: "It came back." };
const ended = (text: string): string => (/[.!?…]$/u.test(text) ? text : `${text}.`);

function stopTexts(stop: AwayStop, hour: Hour): { readonly part: string; readonly title: string; readonly details: string } {
  const since = hour(stop.sinceMilliseconds);
  if (stop.kind === "nothingToDo") return { part: `nothing to do since ${since}`, title: "had nothing more to do", details: "No card or message was waiting for it." };
  if (stop.kind === "limit") return { part: `limit reached at ${since}`, title: "reached the limit of its account", details: stop.untilMilliseconds === null ? "It didn't say when the limit ends." : `It goes on alone at ${hour(stop.untilMilliseconds)}.` };
  if (stop.reason === "stopped by a bot") return { part: `turned off at ${since}`, title: "was turned off by another bot", details: "" };
  // A bot that the app didn't open again didn't fall.
  const hasFallen = stop.reason === "terminal closed" || stop.reason === "opened too often";
  return { part: `${hasFallen ? "fell at" : "off since"} ${since}`, title: hasFallen ? "fell" : "stayed off", details: reasons[stop.reason] };
}
const reasons: Readonly<Record<Exclude<Extract<AwayStop, { kind: "off" }>["reason"], "stopped by a bot">, string>> = {
  "terminal closed": "Its terminal closed.",
  "opened too often": "The app opened it several times, and it closed each time.",
  "not opened after a limit": "The app couldn't open it again after its limit.",
  "conversation not opened": "Its conversation didn't open.",
  "conversation not chosen": "It waits for you to choose its conversation.",
};

type About = { readonly team: TeamView; readonly inbox: InboxView | null; readonly waiting: readonly Waiting[]; readonly order: readonly number[]; readonly now: number };

export function nightOf({ absence, bots, known, withoutWork }: AwayView, { team, inbox, waiting, order, now }: About): Night | null {
  if (!absence) return null;
  const from = absence.beganAtMilliseconds;
  const to = Math.max(absence.endedAtMilliseconds ?? now, from + minute);
  const hour = hoursOf(to - from > day);
  const isLong = to - from > day;
  const at = (moment: number): number => (Math.min(Math.max(moment, from), to) - from) / (to - from);
  const isIn = (moment: number): boolean => moment >= from && moment <= to;
  const names = new Map(team.bots.map(({ id, name }) => [id, name]));
  // One that asked to be called later still has something to do.
  const back = new Map(team.bots.map((bot) => [bot.id, backText(bot, now)]));
  const isPaused = Boolean(team.queue.pause);
  const prefixes = new Map(team.projects.map(({ id, cardPrefix }) => [id, cardPrefix]));
  const cut = new Set((inbox?.crashes ?? []).filter(({ sinceMilliseconds }) => isIn(sinceMilliseconds)).flatMap(({ turns }) => turns.map(({ bot }) => bot)));
  const cardKey = ({ project, number }: AwayCard): string => [prefixes.get(project), number].filter(Boolean).join("-");
  const cardLine = (card: AwayCard, texts: readonly string[]) => ({ title: card.title, details: [cardKey(card), texts.join(" ")].filter(Boolean).join(" · "), when: hour(card.atMilliseconds), place: { kind: "card", project: card.project, number: card.number } }) as const;

  function rowOf({ bot, pieces, ended: done, failed, stop: lastStop }: AwayBot): readonly NightRow[] {
    const name = names.get(bot);
    if (name === undefined) return [];
    const asks = waiting.filter((one) => one.bot === bot && one.sinceMilliseconds <= to).toSorted((one, other) => one.sinceMilliseconds - other.sinceMilliseconds);
    const [first] = asks;
    const comesBack = lastStop?.kind === "nothingToDo" ? (back.get(bot) ?? null) : null;
    const stop = comesBack === null ? lastStop : null;
    const stopped = stop && stopTexts(stop, hour);
    const sinceText = (moment: number): string => (moment < from ? hoursOf(true)(moment) : hour(moment));
    return [{
      bot,
      name,
      pieces: pieces.map(({ beganAtMilliseconds, endedAtMilliseconds }) => ({ from: at(beganAtMilliseconds), to: at(endedAtMilliseconds) })),
      marks: [
        ...(first && isIn(first.sinceMilliseconds) ? [{ kind: "asks", at: at(first.sinceMilliseconds) } as const] : []),
        ...failed.map(({ atMilliseconds }) => ({ kind: "failed", at: at(atMilliseconds) }) as const),
        ...done.map(({ atMilliseconds }) => ({ kind: "ended", at: at(atMilliseconds) }) as const),
      ],
      parts: [
        { text: done.length ? countText(done.length, "card ended", "cards ended") : "no card ended", isStrong: false },
        ...(failed.length ? [{ text: `${failed.length} failed or came back`, isStrong: false }] : []),
        ...(first ? [{ text: `waits for you since ${sinceText(first.sinceMilliseconds)}`, isStrong: true }] : []),
        ...(stopped ? [{ text: stopped.part, isStrong: true }] : []),
        ...(comesBack === null || isPaused ? [] : [{ text: comesBack, isStrong: false }]),
        ...(cut.has(bot) ? [{ text: "cut by the crash", isStrong: false }] : []),
      ],
      lines: [
        ...asks.map((one, index) => ({ key: `asks ${index}`, mark: "asks", title: one.text, details: "", when: sinceText(one.sinceMilliseconds), place: one.place }) as const),
        ...failed.map((card, index) => ({ key: `failed ${index}`, mark: "problem", ...cardLine(card, [ways[card.kind], ...(card.text ? [ended(card.text)] : []), ...(card.endedLaterAtMilliseconds === null ? [] : [`It ended at ${hour(card.endedLaterAtMilliseconds)}.`])]) }) as const),
        ...(stop && stopped ? [{ key: "stop", mark: stop.kind === "nothingToDo" ? null : "problem", title: `${name} ${stopped.title}`, details: stopped.details, when: hour(stop.sinceMilliseconds), place: { kind: "conversation", bot, target: null } } as const] : []),
        ...done.toSorted((one, other) => other.atMilliseconds - one.atMilliseconds).map((card) => ({ key: `ended ${card.project} ${card.number}`, mark: null, ...cardLine(card, card.text ? [card.text] : []) }) as const),
      ],
    }];
  }

  const place = new Map(order.map((bot, index) => [bot, index]));
  const rows = bots.toSorted((one, other) => (place.get(one.bot) ?? order.length) - (place.get(other.bot) ?? order.length)).flatMap(rowOf);
  const gaps = gapsOf(known, from, to);
  return {
    title: `Since ${hour(from)}`,
    hours: [0, 1, 2, 3].map((part) => hour(from + ((to - from) * part) / 3)),
    gaps: gaps.map(({ beganAtMilliseconds, endedAtMilliseconds }) => ({ from: at(beganAtMilliseconds), to: at(endedAtMilliseconds) })),
    unknown: unknownText(gaps, from, to, hour),
    rows,
    idle: withoutWork.flatMap((bot) => names.get(bot) ?? []),
    empty: rows.length ? [] : [`You were away for ${durationText(to - from)}, since ${isLong ? hour(from) : hoursOf(false)(from)}.`, waiting.length || inbox?.crashes?.length ? "No card ended." : "No card ended, and nobody waits for you."],
  };
}

// Two marks that would be one over the other become the one that matters more. The text of the row has the count of all.
export function marksFor(marks: readonly Mark[], width: number): readonly Mark[] {
  const kept: Mark[] = [];
  for (const mark of marks) if (kept.every((one) => Math.abs(one.at - mark.at) * width >= closestMarks)) kept.push(mark);
  return kept;
}
