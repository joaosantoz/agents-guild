import type { InboxLineView, InboxView } from "../../contract/inbox.ts";
import type { BotView } from "../../contract/team.ts";
import { stoppedByUser } from "../rooms/text.ts";
import { changeBot } from "../team/requests.ts";
import { aboutCut, type Crash, crashNotice, crashTitle, type CutTurn, keyOfCrash, staysText, whatWasCut } from "./crash-text.ts";
import { type Action, endedItem, type Known, type Place } from "./lines.ts";
import type { Need } from "./needs.ts";

export type CutRow = {
  readonly key: string;
  readonly bot: number;
  readonly delivery: number;
  readonly name: string;
  readonly isOff: boolean;
  readonly what: string;
  readonly about: string;
  readonly reason: string | null;
  readonly actions: readonly Action[];
  readonly place: Place | null;
  readonly placeText: string;
};

const cutsOf = ({ crashes = [] }: InboxView): ReadonlySet<number> => new Set(crashes.flatMap(({ turns }) => turns.map(({ delivery }) => delivery)));

export const crashesOf = (inbox: InboxView | null): readonly Crash[] => (inbox?.crashes ?? []).filter(({ turns }) => turns.length).toSorted((first, second) => second.sinceMilliseconds - first.sinceMilliseconds);

// What a crash has isn't repeated in the line of its bot, and the user has nothing to decide about a message that they stopped on the page. A line with nothing else leaves.
export function shownInbox(inbox: InboxView): InboxView {
  const cuts = cutsOf(inbox);
  const lines = inbox.lines.flatMap((line): readonly InboxLineView[] => {
    if (line.kind !== "stopped") return [line];
    const interrupted = line.interrupted.filter(({ delivery, reason }) => !cuts.has(delivery) && reason !== stoppedByUser);
    if (interrupted.length === line.interrupted.length) return [line];
    return interrupted.length || line.inDoubt.length || line.box ? [{ ...line, interrupted }] : [];
  });
  return lines.length === inbox.lines.length && lines.every((line, index) => line === inbox.lines[index]) ? inbox : { ...inbox, lines };
}

// The message of the user keeps the buttons that it had in the line of its bot.
function ownActions({ delivery, message }: CutTurn, bot: BotView, { lines }: InboxView, known: Known): readonly Action[] {
  if (message?.author !== "user") return [];
  const ended = lines.flatMap((line) => (line.kind === "stopped" && line.bot === bot.id ? line.interrupted : [])).find((one) => one.delivery === delivery);
  return ended ? endedItem(ended, bot, "Interrupted", known).actions : [];
}

export function cutRows({ crash, turns }: Crash, inbox: InboxView, known: Known): readonly CutRow[] {
  return turns.flatMap((turn) => {
    const bot = known.team.bots.find(({ id }) => id === turn.bot);
    if (!bot) return [];
    const { delivery, card, stays } = turn;
    const what = whatWasCut(turn, known.team.projects.find(({ id }) => id === bot.project)?.cardPrefix ?? "");
    const turnOn: Action = { text: "Turn on", label: `Turn on ${bot.name}`, question: null, send: (ask) => changeBot(ask, bot.id, "start") };
    const leadsToCard = card !== null && stays !== null && stays !== "botOff";
    return [{
      key: `${keyOfCrash(crash)} ${delivery}`,
      bot: bot.id,
      delivery,
      name: bot.name,
      isOff: stays === "botOff",
      what,
      about: aboutCut(turn),
      reason: stays && staysText[stays],
      actions: [...(stays === "botOff" ? [turnOn] : []), ...ownActions(turn, bot, inbox, known)],
      place: leadsToCard ? { kind: "card", project: bot.project, number: card } : null,
      placeText: leadsToCard ? `Open ${what}` : "",
    }];
  });
}

export function crashNeed(crash: Crash): Need {
  const key = keyOfCrash(crash.crash);
  const bots = crash.turns.map(({ bot }) => bot);
  return { key, bot: bots[0] ?? 0, bots, sinceMilliseconds: crash.sinceMilliseconds, shown: { key, bot: crashTitle(crash), state: "", tone: "error", details: "", text: crashNotice(crash), notes: [], items: [], actions: [], place: null, placeText: "" } };
}
