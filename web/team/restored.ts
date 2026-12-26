import type { RestoredLineView, RestoredMessagesAnswer, RestoreView } from "../../contract/restores.ts";
import type { BotView, TeamView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { canTurnOff } from "./text.ts";
import { messagesText, states, timeText } from "./queue-text.ts";

type Part = { readonly before: number | null; readonly messages: readonly RestoredLineView[]; readonly hasMore: boolean };
export type RestoredList = { readonly messages: readonly RestoredLineView[]; readonly hasMore: boolean; readonly problem: string | null };

export const emptyList: RestoredList = { messages: [], hasMore: true, problem: null };

export function createRestoredList(ask: Ask, restore: number, onList: (list: RestoredList) => void) {
  let parts: readonly Part[] = [];
  let work: Promise<void> = Promise.resolve();
  let isRefreshAsked = false;

  async function read(before: number | null): Promise<Part> {
    const response = await ask(`/api/team/restores/${restore}/messages${before === null ? "" : `?before=${before}`}`);
    if (!response.ok) throw new Error("refused");
    return { before, ...((await response.json()) as RestoredMessagesAnswer) };
  }

  const show = (problem: string | null) => onList({ messages: parts.flatMap(({ messages }) => messages), hasMore: parts.at(-1)?.hasMore ?? true, problem });

  function inTurn(change: () => Promise<readonly Part[]>): Promise<void> {
    work = work.then(async () => {
      try {
        parts = await change();
        show(null);
      } catch {
        show("The list couldn't be read. Try again.");
      }
    });
    return work;
  }

  return {
    more: () =>
      inTurn(async () => {
        const last = parts.at(-1);
        return last && !last.hasMore ? parts : [...parts, await read(last?.messages.at(-1)?.delivery ?? null)];
      }),
    refresh: (): Promise<void> => {
      if (isRefreshAsked) return work;
      isRefreshAsked = true;
      return inTurn(() => {
        isRefreshAsked = false;
        return Promise.all(parts.map(({ before }) => read(before)));
      });
    },
  };
}

export const teamKey = ({ queue, bots }: Pick<TeamView, "queue" | "bots">): string => JSON.stringify([bots.map(({ id, name, state }) => [id, name, state.kind]), queue.bots.map(({ bot, waiting, deliveries }) => [bot, waiting, deliveries.map(({ id, state }) => [id, state])])]);

function countsText({ cancelled, inDoubt, cancelledRuns }: RestoreView): string {
  return [cancelled ? `${messagesText(cancelled)} cancelled` : "", inDoubt ? `${messagesText(inDoubt)} in doubt` : "", cancelledRuns ? `the work on ${cancelledRuns} ${cancelledRuns === 1 ? "card" : "cards"} cancelled` : ""].filter(Boolean).join(", ");
}

export const restoreTitle = (restore: RestoreView, now: number): string => `Copy restored at ${timeText(restore.restoredAtMilliseconds, now)}: ${countsText(restore)}`;

export const noticeText = (restore: RestoreView, now: number): string => `${restoreTitle(restore, now)}. The app didn't send them again. They may have gone out after the copy was made.`;

const ended = {
  finished: { text: "Finished", tone: "finished" },
  interrupted: { text: "Interrupted", tone: "error" },
  failed: { text: "Failed", tone: "error" },
  cancelled: { text: "Cancelled", tone: "stopped" },
} as const;

const obstacles: Readonly<Record<NonNullable<RestoredLineView["cannotSendBecause"]>, string | null>> = {
  alreadySent: "You sent it again.",
  inLaterCopy: "You sent it again, and a later copy changed it. Look at the list of that copy.",
  inDoubt: null,
  botRemoved: "This bot was removed.",
  botArchived: "This bot is archived.",
  roomRemoved: "This room was removed.",
  leftRoom: "The bot isn't in this room anymore.",
};

const endedBadly = new Set<RestoredLineView["now"]["state"]>(["failed", "interrupted", "cancelled"]);
const authors = { user: "You", app: "The app", bot: "A bot" } as const;

export function restoredText(line: RestoredLineView, now: number) {
  const { state, reason } = line.now;
  const { text, tone } = { ...states, ...ended }[state];
  return {
    state: text,
    tone,
    title: `${line.authorName ?? authors[line.author]} to ${line.bot}${line.room === null ? "" : ` in ${line.room}`} · ${timeText(line.createdAtMilliseconds, now)}`,
    notes: [
      line.cannotSendBecause && obstacles[line.cannotSendBecause],
      line.outcome === "inDoubt" && state === "unconfirmed" ? "It is in the list of the bot, where you can send it again or cancel it." : null,
      line.cannotSendBecause === "alreadySent" && endedBadly.has(state) ? "Write to the bot if it still needs this message." : null,
      (line.isSentAgain || line.outcome === "inDoubt") && reason ? `Reason: ${reason}` : null,
    ].filter((note) => note !== null),
  };
}

export function sendRestoredText(bot: BotView | null): string {
  if (!bot) return "This bot was removed, so the message can't be sent again.";
  const twice = "The bot may have received this message after the copy was made. If it did, it receives it twice.";
  return canTurnOff(bot) ? twice : `${twice} ${bot.name} is off, so the message waits until you turn it on.`;
}
