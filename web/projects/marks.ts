import type { InboxLineView, InboxView } from "../../contract/inbox.ts";
import type { BotView } from "../../contract/team.ts";
import { waitsIn } from "../inbox/waits.ts";

type Bots = readonly Pick<BotView, "id" | "project">[];

export type Marks = { readonly waits: number; readonly hasNew: boolean };

export function inboxOf(inbox: InboxView | null, bots: Bots, project: number | null): InboxView | null {
  const own = new Set(bots.filter((bot) => bot.project === project).map(({ id }) => id));
  const isOwn = (line: InboxLineView): boolean => {
    if (line.kind === "waitEnded") return line.owner.project === project;
    return (line.kind === "limit" ? line.bots : [line.bot]).some((bot) => own.has(bot));
  };
  const crashes = inbox?.crashes?.filter(({ turns }) => turns.some(({ bot }) => own.has(bot)));
  return inbox && { ...inbox, lines: inbox.lines.filter(isOwn), ...(crashes && { crashes }) };
}

export function marksOf(project: number, inbox: InboxView | null, bots: readonly Pick<BotView, "id" | "project" | "unseenAnswer">[]): Marks {
  return { waits: waitsIn(inboxOf(inbox, bots, project)), hasNew: bots.some((bot) => bot.project === project && bot.unseenAnswer !== null) };
}
