import type { AccountLimit, LimitsOfAgent, PeriodOfBot, UsageAction, UsageAnswer, UsageBot, UsageOfBot, UsagePeriod, UsageTokens } from "../../contract/usage.ts";

export const usageUsage = `Usage:
  guild usage [--json]
  guild usage --from TIME --to TIME [--json]

Without a period, it shows the tokens of today, of the last 7 days and of all time, and the limits of the account.
TIME is in the time zone of the server, a day such as 2026-01-31 or a quarter of an hour such as "2026-01-31 06:15".
The period includes --from and ends just before --to.
`;

type Tokens = UsageTokens | null;
type Models = readonly { readonly model: string; readonly tokens: UsageTokens }[];
type Row = { readonly name: string; readonly isRemoved: boolean; readonly state: string; readonly readAtMilliseconds: number | null; readonly agentsNotKnown: readonly string[]; readonly agentWithUntoldRequests?: string; readonly tokens: Tokens; readonly models: Models };
type Table = { readonly team: Tokens; readonly rows: readonly Row[] };
type View = Extract<UsageAnswer, { readonly kind: "usage" }>;
type OfPeriod = Extract<UsageAnswer, { readonly kind: "usageOfPeriod" }>;

const jsonOption = "--json";
const hour = 60 * 60_000;
const nothing: UsageTokens = { input: 0, cacheWritten: 0, cacheRead: 0, output: 0 };

export function usageActionOf(words: readonly string[]): UsageAction | null {
  const [from, start, to, end, ...others] = words.at(-1) === jsonOption ? words.slice(0, -1) : words;
  if (from === undefined) return { kind: "readUsage", period: null };
  if (from !== "--from" || start === undefined || to !== "--to" || end === undefined || others.length) return null;
  return { kind: "readUsage", period: { from: start, to: end } };
}

const inOneLine = (text: string): string => text.replaceAll(/\s+/g, " ");

const digits = (count: number): string => count.toLocaleString("en");

const hourIn = (milliseconds: number, timeZone: string): string => new Date(milliseconds).toLocaleString("sv-SE", { timeZone, dateStyle: "short", timeStyle: "short" });

const cells = ({ input, cacheWritten, cacheRead, output }: UsageTokens): string =>
  `input ${digits(input + cacheWritten)}, output ${digits(output)}, cached ${digits(cacheRead)}, total ${digits(input + cacheWritten + cacheRead + output)}`;

const partsOf = (use: UsageOfBot): Pick<Row, "tokens" | "models"> => (use.kind === "known" ? { tokens: use.tokens, models: use.models } : { tokens: null, models: [] });

const readAtOf = ({ reading }: UsageBot): number | null => (reading.kind === "read" || reading.kind === "old" ? reading.readAtMilliseconds : null);

function usesIn(period: UsagePeriod, bots: readonly UsageBot[]): readonly UsageOfBot[] {
  if (period.kind === "known") return period.bots;
  return bots.filter(({ isRemoved }) => !isRemoved).map((bot) => (period.kind === "noAnswers" && readAtOf(bot) !== null ? { kind: "known", bot: bot.bot, tokens: nothing, models: [] } : { kind: "notKnown", bot: bot.bot }));
}

function teamIn(period: UsagePeriod): Tokens {
  if (period.kind === "known") return period.team;
  return period.kind === "noAnswers" ? nothing : null;
}

const untoldIn = ({ agentWithUntoldRequests }: Pick<Row, "agentWithUntoldRequests">) => (agentWithUntoldRequests === undefined ? {} : { agentWithUntoldRequests });

function untoldNotes(bots: readonly Pick<Row, "isRemoved" | "agentWithUntoldRequests">[]): readonly string[] {
  const untold = [...new Set(bots.flatMap(({ isRemoved, agentWithUntoldRequests }) => (isRemoved ? [] : (agentWithUntoldRequests ?? []))))];
  return untold.map((agent) => `${inOneLine(agent)} makes some small requests without telling their tokens, so its numbers leave them out.`);
}

function tableOf(period: UsagePeriod, bots: readonly UsageBot[]): Table {
  const rows = usesIn(period, bots).flatMap((use) => {
    const bot = bots.find((other) => other.bot === use.bot);
    return bot ? [{ name: bot.name, isRemoved: bot.isRemoved, state: bot.reading.kind, readAtMilliseconds: readAtOf(bot), agentsNotKnown: bot.agentsThatDoNotTell, ...untoldIn(bot), ...partsOf(use) }] : [];
  });
  return { team: teamIn(period), rows };
}

const rowOfPeriod = ({ use, name, isRemoved, lastReadAtMilliseconds, agentsThatDoNotTell, ...rest }: PeriodOfBot): Row => {
  const state = agentsThatDoNotTell.length ? "notTold" : "notReadYet";
  return { name, isRemoved, state: use.kind === "known" ? "read" : state, readAtMilliseconds: lastReadAtMilliseconds, agentsNotKnown: agentsThatDoNotTell, ...untoldIn(rest), ...partsOf(use) };
};

function whyNotKnown({ state, readAtMilliseconds, agentsNotKnown }: Row, timeZone: string): string {
  if (state === "notTold") return `${agentsNotKnown.join(", ")} doesn't tell its tokens`;
  if (state === "neverRead") return "the app couldn't read its numbers";
  return readAtMilliseconds === null ? "the app hasn't read its numbers yet" : `its last good reading is of ${hourIn(readAtMilliseconds, timeZone)}`;
}

function rowLines(row: Row, timeZone: string): readonly string[] {
  const name = `  ${inOneLine(row.name)}${row.isRemoved ? " (removed)" : ""}`;
  if (!row.tokens) return [`${name}: not known, ${whyNotKnown(row, timeZone)}`];
  const old = row.state === "old" && row.readAtMilliseconds !== null ? `, read at ${hourIn(row.readAtMilliseconds, timeZone)}` : "";
  return [
    `${name}: ${cells(row.tokens)}${old}`,
    ...row.models.map(({ model, tokens }) => `    ${inOneLine(model)}: ${cells(tokens)}`),
    ...row.agentsNotKnown.map((agent) => `    ${inOneLine(agent)}: not known, it doesn't tell its tokens`),
  ];
}

function tableLines({ team, rows }: Table, timeZone: string): readonly string[] {
  const missing = rows.filter(({ tokens }) => !tokens).length;
  const without = missing ? `, without ${missing} ${missing === 1 ? "bot" : "bots"} not known` : "";
  return [`  All the bots: ${team ? `${cells(team)}${without}` : "not known"}`, ...rows.flatMap((row) => rowLines(row, timeZone))];
}

function limitNameOf({ limit }: AccountLimit): string {
  if (limit.kind === "weekOfModel") return `Week, ${inOneLine(limit.model)}`;
  return { session: "Session", week: "Week", other: "Another limit" }[limit.kind];
}

// After the reset the saved number says nothing. Before it, the use only goes up.
function limitIn({ limit, usedPercent, resetsAtMilliseconds }: AccountLimit, readAt: number, now: number) {
  const wasReset = resetsAtMilliseconds !== null && resetsAtMilliseconds <= now;
  const percent = usedPercent === null || wasReset ? null : Math.floor(usedPercent);
  return { kind: limit.kind, model: limit.kind === "weekOfModel" ? limit.model : null, usedPercent: percent, isAtLeast: percent !== null && resetsAtMilliseconds !== null && now - readAt > hour, resetsAtMilliseconds };
}

const withoutLimits = { nothingSaved: "not known, it has no limits saved for this account", neverRead: "not known, the app couldn't read them", notTold: "not known, it doesn't tell its limits" } as const;

function limitLines(limits: LimitsOfAgent, now: number, timeZone: string): readonly string[] {
  const agent = inOneLine(limits.agent);
  if (!("limits" in limits)) return [`  ${agent}: ${withoutLimits[limits.kind]}`];
  const lines = limits.limits.map((one) => {
    const { usedPercent, isAtLeast, resetsAtMilliseconds: resetsAt } = limitIn(one, limits.readAtMilliseconds, now);
    const resets = resetsAt === null ? "" : `, ${resetsAt <= now ? "reset" : "resets"} at ${hourIn(resetsAt, timeZone)}`;
    return `    ${limitNameOf(one)}: ${usedPercent === null ? "not known" : `${isAtLeast ? "at least " : ""}${usedPercent}% used`}${resets}`;
  });
  return [`  ${agent}, read at ${hourIn(limits.readAtMilliseconds, timeZone)}`, ...lines];
}

const states = { firstReading: "Not known yet: the app is reading the numbers for the first time. Try again in some minutes.", neverRead: "Not known: the app couldn't read the numbers.", noProject: "Not known: there is no project." } as const;

function sinceText(period: UsagePeriod): string {
  return period.kind === "noAnswers" ? "no answers found yet" : `since ${period.firstDay}`;
}

function tokensText({ usage, timeZone }: View): readonly string[] {
  if (!("bots" in usage)) return [states[usage.kind]];
  const title = `Read at ${hourIn(usage.readAtMilliseconds, timeZone)}, ${timeZone}.${usage.kind === "old" ? " The app couldn't read the numbers after that." : ""}`;
  const periods = [["Today", usage.today], ["Last 7 days", usage.lastSevenDays], ["All time", usage.allTime]] as const;
  return [title, ...untoldNotes(usage.bots), ...periods.flatMap(([name, period]) => ["", `${name}, ${sinceText(period)}`, ...tableLines(tableOf(period, usage.bots), timeZone)])];
}

const periodText = ({ from, to, timeZone, firstDay, team, bots }: OfPeriod): readonly string[] => [
  `From ${from} to ${to}, ${timeZone}.`,
  firstDay === null ? "No answers found yet." : `The first answer that the app found is of ${firstDay}.`,
  ...untoldNotes(bots),
  ...tableLines({ team, rows: bots.map(rowOfPeriod) }, timeZone),
];

// A program doesn't read zero where no answer told it.
const tokensForProgram = (tokens: UsageTokens) => ({ ...tokens, cacheWritten: tokens.writtenNotTold && tokens.cacheWritten === 0 ? null : tokens.cacheWritten });

const tableForProgram = ({ team, rows }: Table) => ({
  team: team && tokensForProgram(team),
  botsNotKnown: rows.filter(({ tokens }) => !tokens).length,
  bots: rows.map((row) => ({ ...row, tokens: row.tokens && tokensForProgram(row.tokens), models: row.models.map(({ model, tokens }) => ({ model, tokens: tokensForProgram(tokens) })) })),
});

function viewForProgram({ nowMilliseconds, timeZone, usage, limits }: View) {
  const read = "bots" in usage ? usage : null;
  const periodOf = (period: UsagePeriod) => ({ firstDay: period.kind === "noAnswers" ? null : period.firstDay, ...tableForProgram(tableOf(period, read?.bots ?? [])) });
  return {
    timeZone,
    nowMilliseconds,
    state: usage.kind,
    readAtMilliseconds: read?.readAtMilliseconds ?? null,
    today: read && periodOf(read.today),
    lastSevenDays: read && periodOf(read.lastSevenDays),
    allTime: read && periodOf(read.allTime),
    limits: limits.map((one) => ("limits" in one ? { ...one, limits: one.limits.map((limit) => limitIn(limit, one.readAtMilliseconds, nowMilliseconds)) } : { agent: one.agent, kind: one.kind, readAtMilliseconds: null, limits: null })),
  };
}

const periodForProgram = ({ from, to, timeZone, firstDay, team, bots }: OfPeriod) => ({ timeZone, from, to, firstDay, ...tableForProgram({ team, rows: bots.map(rowOfPeriod) }) });

// A letter that the terminal could obey, such as one that changes the direction of the text, is still valid JSON this way.
const inAscii = (json: string): string => json.replaceAll(/[^\x20-\x7e]/g, (letter) => `\\u${letter.charCodeAt(0).toString(16).padStart(4, "0")}`);

export function usageText(answer: UsageAnswer, words: readonly string[]): string {
  if (words.at(-1) === jsonOption) return inAscii(JSON.stringify(answer.kind === "usage" ? viewForProgram(answer) : periodForProgram(answer)));
  if (answer.kind === "usageOfPeriod") return periodText(answer).join("\n");
  return [...tokensText(answer), "", "Limits of the account", ...answer.limits.flatMap((limits) => limitLines(limits, answer.nowMilliseconds, answer.timeZone))].join("\n");
}
