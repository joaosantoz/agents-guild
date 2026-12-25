import type { UsageStore } from "../ports/usage.ts";
import { type AskedPeriod, localText, usagePeriodOf } from "./usage-period.ts";
import type { UsageReadings } from "./usage.ts";

export type UsageAction = { readonly kind: "readUsage"; readonly period: AskedPeriod | null };

type View = NonNullable<Awaited<ReturnType<UsageReadings["read"]>>>;
type PeriodRead = Extract<Awaited<ReturnType<UsageReadings["readPeriod"]>>, { readonly kind: "known" }>;

export type UsageCommandAnswer =
  | ({ readonly kind: "usage"; readonly timeZone: string } & View)
  | ({ readonly kind: "usageOfPeriod"; readonly timeZone: string; readonly from: string; readonly to: string } & Omit<PeriodRead, "kind">)
  | { readonly kind: "refused"; readonly reason: string };

export type UsageCommandParts = { readonly usage: Pick<UsageReadings, "read" | "readPeriod">; readonly store: Pick<UsageStore, "projectOf">; readonly now: () => number };

export type UsageCommand = (session: number, action: UsageAction) => Promise<UsageCommandAnswer | null>;

const timeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

const refused = (reason: string): UsageCommandAnswer => ({ kind: "refused", reason });

export function createUsageCommand({ usage, store, now }: UsageCommandParts): UsageCommand {
  async function ofPeriod(project: number, asked: AskedPeriod): Promise<UsageCommandAnswer> {
    const period = usagePeriodOf(asked, now());
    if (period.kind === "refused") return refused(period.reason);
    const read = await usage.readPeriod(project, period);
    if (read.kind === "onlyDays") return refused(`Not known: before ${localText(read.sinceMilliseconds)} the app has only the tokens of whole days. Use --from and --to with a day and no hour, or begin at that hour or later.`);
    if (read.kind === "beforeFirstAnswer") return refused(`Not known: the first answer that the app found is of ${read.firstDay}.`);
    const { firstDay, team, bots } = read;
    return { kind: "usageOfPeriod", timeZone: timeZone(), from: localText(period.fromMilliseconds), to: localText(period.toMilliseconds), firstDay, team, bots };
  }

  // The project is always the one of the bot that calls.
  return async (session, { period }) => {
    try {
      const project = store.projectOf(session);
      if (project === null) return null;
      if (period) return await ofPeriod(project, period);
      const view = await usage.read(project);
      return view && { kind: "usage", timeZone: timeZone(), ...view };
    } catch {
      return refused("The numbers of the team can't be read. Try again.");
    }
  };
}
