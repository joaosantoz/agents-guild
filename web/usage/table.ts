import type { UsageBot, UsageOfBot, UsageOfTeam, UsagePeriod, UsageTokens } from "../../contract/usage.ts";
import { dayText, hourText, whenText } from "./hours.ts";
import { agentName, listText } from "./names.ts";

export const periods = { today: "Today", lastSevenDays: "Last 7 days", allTime: "All time" } as const;
export type Period = keyof typeof periods;

export type ReadUsage = Extract<UsageOfTeam, { readonly kind: "ready" | "old" }>;

export type Cell = { readonly label: string; readonly text: string; readonly isMain: boolean };
export type ModelRow = { readonly model: string; readonly cells: readonly Cell[] | null };
export type BotRow = {
  readonly bot: number;
  readonly name: string;
  readonly notes: readonly string[];
  readonly readAt: string | null;
  readonly part: number | null;
  readonly cells: readonly Cell[] | null;
  readonly models: readonly ModelRow[];
};
export type UsageTable = { readonly team: readonly Cell[] | null; readonly teamNote: string | null; readonly rows: readonly BotRow[] };

const nothing: UsageTokens = { input: 0, cacheWritten: 0, cacheRead: 0, output: 0 };
const spentOf = ({ input, cacheWritten, output }: UsageTokens) => input + cacheWritten + output;
const digits = (count: number) => count.toLocaleString("en");

function cellsOf(tokens: UsageTokens): readonly Cell[] {
  return [
    { label: "Input", text: digits(tokens.input + tokens.cacheWritten), isMain: true },
    { label: "Output", text: digits(tokens.output), isMain: true },
    { label: "Cached", text: digits(tokens.cacheRead), isMain: false },
    { label: "Total", text: digits(spentOf(tokens) + tokens.cacheRead), isMain: false },
  ];
}

function notesOf({ reading, agentsThatDoNotTell }: UsageBot): readonly string[] {
  if (reading.kind === "neverRead") return ["The app couldn't read its numbers."];
  if (reading.kind === "notReadYet") return ["The app hasn't read its numbers yet."];
  if (!agentsThatDoNotTell.length) return [];
  const isOne = agentsThatDoNotTell.length === 1;
  const names = listText(agentsThatDoNotTell.map(agentName));
  if (reading.kind === "notTold") return [`${names} ${isOne ? "doesn't tell its" : "don't tell their"} tokens.`];
  return [`Without its answers in ${names}, which ${isOne ? "doesn't tell its" : "don't tell their"} tokens.`];
}

function modelsOf(usage: UsageOfBot, { agentsThatDoNotTell }: UsageBot): readonly ModelRow[] {
  if (usage.kind === "notKnown" || !usage.models.length) return [];
  const known = usage.models.toSorted((one, other) => spentOf(other.tokens) - spentOf(one.tokens));
  return [...known.map(({ model, tokens }) => ({ model, cells: cellsOf(tokens) })), ...agentsThatDoNotTell.map((agent) => ({ model: agentName(agent), cells: null }))];
}

const wasRead = ({ reading }: UsageBot) => reading.kind === "read" || reading.kind === "old";

function usagesIn(period: UsagePeriod, bots: readonly UsageBot[]): readonly UsageOfBot[] {
  if (period.kind === "known") return period.bots;
  const present = bots.filter(({ isRemoved }) => !isRemoved);
  const isZero = (bot: UsageBot) => period.kind === "noAnswers" && wasRead(bot);
  return [...present.filter(isZero).map(({ bot }) => ({ kind: "known", bot, tokens: nothing, models: [] }) as const), ...present.filter((bot) => !isZero(bot)).map(({ bot }) => ({ kind: "notKnown", bot }) as const)];
}

function teamIn(period: UsagePeriod): UsageTokens | null {
  if (period.kind === "known") return period.team;
  return period.kind === "noAnswers" ? nothing : null;
}

function teamNote(count: number): string | null {
  if (!count) return null;
  return `Without ${count} ${count === 1 ? "bot" : "bots"} whose tokens are not known.`;
}

export function tableOf(usage: ReadUsage, chosen: Period, now: number): UsageTable {
  const period = usage[chosen];
  const team = teamIn(period);
  const usages = usagesIn(period, usage.bots);
  const whole = team ? spentOf(team) : 0;
  const rows = usages.flatMap((one): readonly BotRow[] => {
    const bot = usage.bots.find((other) => other.bot === one.bot);
    if (!bot) return [];
    const tokens = one.kind === "known" ? one.tokens : null;
    return [
      {
        bot: bot.bot,
        name: bot.isRemoved ? `${bot.name} (removed)` : bot.name,
        notes: notesOf(bot),
        // When nothing could be read, the line above the table says the hour once.
        readAt: usage.kind === "ready" && bot.reading.kind === "old" ? whenText("Read", bot.reading.readAtMilliseconds, now) : null,
        part: tokens && (whole ? (spentOf(tokens) / whole) * 100 : 0),
        cells: tokens && cellsOf(tokens),
        models: modelsOf(one, bot),
      },
    ];
  });
  return { team: team && cellsOf(team), teamNote: team && teamNote(usages.filter(({ kind }) => kind === "notKnown").length), rows };
}

export function sumNotes({ bots }: ReadUsage): readonly string[] {
  const telling = bots.filter(({ isRemoved, agentsThatDoNotTell }) => !isRemoved && !agentsThatDoNotTell.length);
  const untold = [...new Set(telling.flatMap(({ agentWithUntoldRequests }) => agentWithUntoldRequests ?? []))];
  return [
    // The user chooses the name of an agent in the configuration, and only Claude Code has a total of its own.
    ...(telling.some(({ agentWithUntoldRequests }) => !agentWithUntoldRequests) ? ["Claude Code can count more tokens than this page shows."] : []),
    ...untold.map((agent) => `${agentName(agent)} makes some small requests without telling their tokens, so its numbers leave them out.`),
  ];
}

const hasRows = (period: UsagePeriod) => period.kind === "known" && period.bots.length > 0;

export const hasNoBots = ({ bots, today, lastSevenDays, allTime }: ReadUsage): boolean => bots.every(({ isRemoved }) => isRemoved) && ![today, lastSevenDays, allTime].some(hasRows);

export function failureText(usage: ReadUsage, { rows }: UsageTable, now: number): string | null {
  if (usage.kind === "old") return `The app couldn't read the numbers. The ones below are from ${hourText(usage.readAtMilliseconds, now)}.`;
  const shown = new Set(rows.map(({ bot }) => bot));
  const failed = usage.bots.flatMap(({ bot, name, reading }) => (reading.kind === "old" && shown.has(bot) ? [{ name, readAt: reading.readAtMilliseconds }] : []));
  const [first] = failed;
  if (!first) return null;
  const shownFrom = failed.length === 1 ? `The ones shown for it are from ${hourText(first.readAt, now)}.` : "The ones shown for them are older.";
  return `The app couldn't read the numbers of ${listText(failed.map(({ name }) => name))}. ${shownFrom}`;
}

function sinceText(chosen: Period, period: UsagePeriod): string {
  if (period.kind === "noAnswers") return "No answers found yet.";
  if (chosen === "today") return "Since midnight.";
  return `Since ${dayText(period.firstDay)}, ${chosen === "lastSevenDays" ? "today included" : "the day of the first answer that the app found"}.`;
}

export function periodText(usage: ReadUsage, chosen: Period, now: number): string {
  const since = sinceText(chosen, usage[chosen]);
  return usage.kind === "old" ? since : `${since} ${whenText("Read", usage.readAtMilliseconds, now)}.`;
}
