import type { SavedLimits, UsageSource, UsageStore, UsageSum, UsageTokens, UsedBot } from "../ports/usage.ts";
import { dayBefore, dayOf } from "./usage-days.ts";
import type { UsagePeriod } from "./usage-period.ts";
import type { UsageReader } from "./usage-reading.ts";

const daysBeforeToday = 6;

type Known = { readonly bot: number; readonly tokens: UsageTokens; readonly models: readonly { readonly model: string; readonly tokens: UsageTokens }[] };
type OfBot = ({ readonly kind: "known" } & Known) | { readonly kind: "notKnown"; readonly bot: number };
type Reading = { readonly kind: "read" | "old"; readonly readAtMilliseconds: number } | { readonly kind: "notReadYet" | "neverRead" | "notTold" };
type LimitsOf = { readonly agent: string } & (({ readonly kind: "read" | "old" } & SavedLimits) | { readonly kind: "nothingSaved" | "neverRead" | "notTold" });

export type UsageViewOptions = {
  readonly store: UsageStore;
  readonly reader: UsageReader;
  readonly sources: ReadonlyMap<string, Pick<UsageSource, "readLimits" | "hasUntoldRequests">>;
  readonly now: () => number;
};

const nothing: UsageTokens = { input: 0, cacheWritten: 0, cacheRead: 0, output: 0 };

const sumOf = (all: readonly UsageTokens[]): UsageTokens =>
  all.reduce((sum, { input, cacheWritten, cacheRead, output, writtenNotTold }) => ({ input: sum.input + input, cacheWritten: sum.cacheWritten + cacheWritten, cacheRead: sum.cacheRead + cacheRead, output: sum.output + output, ...((sum.writtenNotTold || writtenNotTold) && { writtenNotTold: true }) }), nothing);

const spentIn = ({ input, cacheWritten, output }: UsageTokens): number => input + cacheWritten + output;

const highestFirst = <Item extends { readonly tokens: UsageTokens }>(items: readonly Item[]): readonly Item[] => items.toSorted((one, other) => spentIn(other.tokens) - spentIn(one.tokens));

const isRemoved = ({ removedAtMilliseconds }: UsedBot): boolean => removedAtMilliseconds !== null;

const wasRead = ({ readAtMilliseconds }: UsedBot): boolean => readAtMilliseconds !== null;

function usesOf(bots: readonly UsedBot[], sums: readonly UsageSum[], isKnown: (bot: UsedBot) => boolean): readonly OfBot[] {
  return bots.map((bot) => {
    const ofBot = sums.filter((sum) => sum.bot === bot.id);
    if (!isKnown(bot)) return { kind: "notKnown", bot: bot.id };
    return { kind: "known", bot: bot.id, tokens: sumOf(ofBot.map(({ tokens }) => tokens)), models: highestFirst(ofBot.map(({ model, tokens }) => ({ model, tokens }))) };
  });
}

function periodFrom(firstDay: string, bots: readonly UsedBot[], sums: readonly UsageSum[], isKnown: (bot: UsedBot) => boolean) {
  const found = usesOf(bots, sums, isKnown);
  const removed = new Set(bots.filter(isRemoved).map(({ id }) => id));
  const known = highestFirst(found.filter((bot) => bot.kind === "known")).filter(({ bot, models }) => models.length > 0 || !removed.has(bot));
  const notKnown = found.filter(({ kind, bot }) => kind === "notKnown" && !removed.has(bot));
  return { kind: "known", firstDay, team: sumOf(known.map(({ tokens }) => tokens)), bots: [...known, ...notKnown] } as const;
}

export function createUsageView({ store, reader, sources, now }: UsageViewOptions) {
  const tells = (agent: string) => sources.has(agent);

  function readingOf({ id, agent, readAtMilliseconds }: UsedBot): Reading {
    const hasFailed = reader.hasFailed(id);
    if (readAtMilliseconds !== null) return { kind: hasFailed ? "old" : "read", readAtMilliseconds };
    if (!tells(agent)) return { kind: "notTold" };
    return { kind: hasFailed ? "neverRead" : "notReadYet" };
  }

  const untoldOf = ({ agent }: UsedBot) => (sources.get(agent)?.hasUntoldRequests ? { agentWithUntoldRequests: agent } : {});

  function limitsOf(agent: string): LimitsOf {
    if (!sources.get(agent)?.readLimits) return { agent, kind: "notTold" };
    const problem = reader.problemOfLimits(agent);
    const saved = store.limits(agent);
    if (saved) return { agent, kind: problem ? "old" : "read", ...saved };
    return { agent, kind: problem === "unreadable" ? "neverRead" : "nothingSaved" };
  }

  // The bots of all the projects are read together, so the state of the reading is the same in all.
  function stateOf(bots: readonly UsedBot[]) {
    const told = bots.filter((bot) => tells(bot.agent));
    const last = Math.max(...told.flatMap(({ readAtMilliseconds }) => readAtMilliseconds ?? []));
    if (!told.length) return { kind: "ready", readAtMilliseconds: now() } as const;
    const haveAllFailed = told.every(({ id }) => reader.hasFailed(id));
    if (last === -Infinity) return { kind: haveAllFailed ? "neverRead" : "firstReading" } as const;
    return { kind: haveAllFailed ? "old" : "ready", readAtMilliseconds: last } as const;
  }

  function usageOf(project: number) {
    const all = store.bots();
    const state = stateOf(all);
    if (!("readAtMilliseconds" in state)) return state;
    const nowMilliseconds = now();
    const [today, week, first] = [dayOf(nowMilliseconds), dayBefore(nowMilliseconds, daysBeforeToday), store.firstDay(project)];
    const sums = first === null ? [] : store.sums(project, first);
    const bots = all.filter((bot) => bot.project === project && (!isRemoved(bot) || sums.some((sum) => sum.bot === bot.id)));
    // An agent that does not tell is not read again, and what another agent of the bot told is still known.
    const isOfToday = ({ agent, readAtMilliseconds }: UsedBot) => readAtMilliseconds !== null && (!tells(agent) || dayOf(readAtMilliseconds) === today);
    return {
      ...state,
      bots: bots.map((bot) => ({ bot: bot.id, name: bot.name, isRemoved: isRemoved(bot), reading: readingOf(bot), agentsThatDoNotTell: tells(bot.agent) ? [] : [bot.agent], ...untoldOf(bot) })),
      today: dayOf(state.readAtMilliseconds) === today ? periodFrom(today, bots, store.sums(project, today), isOfToday) : ({ kind: "notKnown", firstDay: today } as const),
      lastSevenDays: periodFrom(week, bots, store.sums(project, week), wasRead),
      allTime: first === null ? ({ kind: "noAnswers" } as const) : periodFrom(first, bots, sums, wasRead),
    };
  }

  // The numbers of a bot are final after a good reading that began when the period had already ended.
  function usageBetween(project: number, { fromMilliseconds, toMilliseconds, days }: UsagePeriod) {
    const [first, since] = [store.firstDay(project), store.quartersSince()];
    if (first !== null && dayOf(toMilliseconds - 1) < first) return { kind: "beforeFirstAnswer", firstDay: first } as const;
    const hasQuarters = since === null || fromMilliseconds >= since;
    if (!hasQuarters && !days) return { kind: "onlyDays", sinceMilliseconds: since } as const;
    const sums = days && !hasQuarters ? store.sums(project, days.from, days.before) : store.sumsBetween(project, fromMilliseconds, toMilliseconds);
    const isFinal = ({ agent, readAtMilliseconds }: UsedBot) => readAtMilliseconds !== null && (!tells(agent) || readAtMilliseconds >= toMilliseconds);
    // A bot that was removed after the period began, without a good reading since then, may have more tokens in it.
    const mayHaveMore = (bot: UsedBot) => !isFinal(bot) && (bot.removedAtMilliseconds ?? 0) > fromMilliseconds && (bot.readAtMilliseconds ?? 0) < (bot.removedAtMilliseconds ?? 0);
    const bots = store.bots().filter((bot) => bot.project === project && (!isRemoved(bot) || sums.some((sum) => sum.bot === bot.id) || mayHaveMore(bot)));
    const uses = usesOf(bots, sums, isFinal);
    const known = highestFirst(uses.filter((use) => use.kind === "known"));
    const named = [...known, ...uses.filter(({ kind }) => kind === "notKnown")].flatMap((use) => {
      const bot = bots.find(({ id }) => id === use.bot);
      return bot ? [{ use, name: bot.name, isRemoved: isRemoved(bot), lastReadAtMilliseconds: use.kind === "known" ? null : bot.readAtMilliseconds, agentsThatDoNotTell: tells(bot.agent) ? [] : [bot.agent], ...untoldOf(bot) }] : [];
    });
    return { kind: "known", firstDay: first, team: sumOf(known.map(({ tokens }) => tokens)), bots: named } as const;
  }

  return {
    revision: reader.revision,
    readPeriod: async (project: number, period: UsagePeriod) => {
      reader.ask();
      return usageBetween(project, period);
    },
    read: async (project: number | null) => {
      if (project !== null && !store.hasProject(project)) return null;
      await reader.limitsRead();
      reader.ask();
      const agents = [...new Set(store.bots().filter((bot) => !isRemoved(bot)).map(({ agent }) => agent))];
      return { nowMilliseconds: now(), limits: agents.map(limitsOf), usage: project === null ? ({ kind: "noProject" } as const) : usageOf(project) };
    },
  };
}

export type UsageReadings = ReturnType<typeof createUsageView>;
