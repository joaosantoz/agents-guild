import type { BackgroundWorkView, BotView } from "../../contract/team.ts";
import { elapsedText } from "../agents/rows.ts";

export type WorkLine = { readonly name: string; readonly since: string };
export type ShownWork = { readonly kind: "text"; readonly text: string } | { readonly kind: "list"; readonly first: readonly WorkLine[]; readonly rest: readonly WorkLine[]; readonly more: number; readonly unlisted: number };
export type AskedWork = { readonly kind: "notKnown" } | { readonly kind: "list"; readonly first: readonly WorkLine[]; readonly more: number };

const shownFirst = 5;
const kinds: Readonly<Record<BackgroundWorkView["kind"], string>> = { command: "Command", subagent: "Subagent" };

const elapsedOf = ({ startedAtMilliseconds }: BackgroundWorkView, now: number) => elapsedText(now - startedAtMilliseconds);

export function lineOf(work: BackgroundWorkView, now: number): WorkLine {
  const elapsed = elapsedOf(work, now);
  return work.name === null ? { name: kinds[work.kind], since: elapsed } : { name: work.name, since: `${kinds[work.kind]} · ${elapsed}` };
}

export function oldestOf([oldest]: readonly BackgroundWorkView[], total: number, now: number): WorkLine | null {
  if (!oldest) return null;
  const more = total > 1 ? `, and ${total - 1} more` : "";
  return { name: oldest.name ?? kinds[oldest.kind], since: `· ${elapsedOf(oldest, now)}${more}` };
}

export function oldestWork({ background }: BotView, now: number): WorkLine | null {
  return background.kind === "known" ? oldestOf(background.works, background.total, now) : null;
}

export function shownWork({ state, background }: BotView, areAgentsLive: boolean, now: number): ShownWork {
  if (state.kind === "off") return { kind: "text", text: "The bot is off, so it isn't known if work that it left goes on." };
  if (!areAgentsLive || background.kind === "notKnown") return { kind: "text", text: "It isn't known if this bot has work in the background." };
  if (!background.total) return { kind: "text", text: "No work in the background in this session." };
  const lines = background.works.map((work) => lineOf(work, now));
  const first = lines.slice(0, shownFirst);
  return { kind: "list", first, rest: lines.slice(shownFirst), more: background.total - first.length, unlisted: background.total - lines.length };
}

// The work of a bot that is off doesn't depend on the question, so nothing is said about it.
export function askedWork(bot: BotView, areAgentsLive: boolean, now: number): AskedWork | null {
  if (bot.state.kind === "off") return null;
  if (!areAgentsLive || bot.background.kind === "notKnown") return { kind: "notKnown" };
  const shown = shownWork(bot, areAgentsLive, now);
  return shown.kind === "list" ? { kind: "list", first: shown.first, more: shown.more } : null;
}
