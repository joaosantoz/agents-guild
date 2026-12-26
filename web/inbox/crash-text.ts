import type { CutTurnStays, InboxView } from "../../contract/inbox.ts";
import { atText } from "../list/time.ts";

export type Crash = NonNullable<InboxView["crashes"]>[number];
export type CutTurn = Crash["turns"][number];

export const keyOfCrash = (crash: number): string => `crash ${crash}`;
export const canGoOn = ({ stays }: CutTurn): boolean => stays === null;

const countText = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

export const crashTitle = ({ turns }: Crash, isAfterClick = false): string => (isAfterClick ? countText(turns.length, "bot is still cut", "bots are still cut") : countText(turns.length, "bot was cut", "bots were cut"));

function possibleText({ turns }: Crash): string {
  const possible = turns.filter(canGoOn).length;
  if (possible === turns.length) return possible === 1 ? "It can go on." : "All can go on.";
  if (possible === 0) return turns.length === 1 ? "It can't go on yet." : "None can go on yet.";
  return `${possible} can go on, and ${turns.length - possible} can't yet.`;
}

export const crashText = (crash: Crash, now: number): string => `The computer or the terminals stopped. The app saw it ${atText(crash.sinceMilliseconds, now)}. ${possibleText(crash)}`;

export function crashNotice(crash: Crash): string {
  const possible = crash.turns.filter(canGoOn).length;
  return possible ? `${possible} can go on with one click.` : possibleText(crash);
}

export const staysText: Readonly<Record<CutTurnStays, string>> = {
  botOff: "It is off. Turn it on, and it can go on from here.",
  cardChanged: "The card changed after the crash. Start it on its page.",
  checkNotConfirmed: "Its Check has to be confirmed first.",
  cardRefused: "The card can't start now. Its page says why.",
};

export function whatWasCut({ card, message }: CutTurn, prefix: string): string {
  if (card !== null) return `${prefix ? `${prefix}-` : ""}${card}`;
  if (message?.author === "user") return "Your message";
  if (message?.author === "bot") return `Message of ${message.bot ?? "a bot"}`;
  return "Message of the app";
}

export const aboutCut = ({ card, title, message }: CutTurn): string => (card === null ? message?.firstWords || "Only images, without text." : (title ?? ""));

export const lostText = ({ turns }: Crash): string =>
  [
    "If you close this, these bots don't go on from here.",
    ...(turns.some(({ message }) => message?.author === "user") ? ["Your own messages stay in the Inbox, with Send again."] : []),
    ...(turns.some(({ message }) => message?.author === "bot") ? ["A message of another bot isn't sent again."] : []),
    ...(turns.some(({ card }) => card !== null) ? ["You start a card on its page."] : []),
  ].join(" ");

export const noneWentOn = "No bot went on. The reasons are below.";
export const goesOnAlready = "These bots go on already.";
export function goesOnText(count: number, isPaused: boolean): string {
  if (isPaused) return `${countText(count, "bot goes", "bots go")} on when you resume the team.`;
  return count === 1 ? "1 bot goes on now." : `${count} bots go on, one every 20 seconds.`;
}
