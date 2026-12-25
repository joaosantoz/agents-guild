import type { BotPermissionsAnswer, StarterChangedAnswer } from "../../contract/board.ts";
import { atText } from "../list/time.ts";
import type { Sent } from "./requests.ts";

type Starts = BotPermissionsAnswer["starts"];

export type StartsLine = { readonly text: string; readonly isFull: boolean };

export const failuresText = "After 3 failures in a row, only you can start that card.";
export const lostText = "The server didn't answer. It is safe to try again.";

// Only the server says that a limit ended. The page writes the hour that it gave.
export function startsLines({ open, mostOpen, inADay, mostInADay, nextStartAtMilliseconds: next }: Starts, now: number): readonly StartsLine[] {
  const full = [
    ...(open >= mostOpen ? [`${open} of ${mostOpen} open cards. It can start another when one of them ends.`] : []),
    ...(inADay >= mostInADay ? [`${inADay} of ${mostInADay} starts in 24 hours.${next === null ? "" : ` It can start another ${atText(next, now)}.`}`] : []),
  ];
  return full.length ? full.map((text) => ({ text, isFull: true })) : [{ text: `${open} of ${mostOpen} open cards, and ${inADay} of ${mostInADay} starts in 24 hours.`, isFull: false }];
}

const goesOnText = (count: number): string => (count === 1 ? "1 card that runs goes on." : `${count} cards that run go on.`);
const cancelledText = (count: number): string => (count === 1 ? "1 card that waited was cancelled." : `${count} cards that waited were cancelled.`);

export const takenBackText = ({ cancelled, goesOn }: StarterChangedAnswer): string => ["Taken back.", ...(cancelled ? [cancelledText(cancelled)] : []), ...(goesOn ? [goesOnText(goesOn)] : [])].join(" ");

// The answer was lost, so nobody knows how many cards were cancelled.
export const takenBackUnseenText = ({ running }: Starts): string => ["Taken back. If cards waited, they were cancelled.", ...(running ? [goesOnText(running)] : [])].join(" ");

export const starterPoints = ({ mostOpen, mostInADay }: Starts): readonly string[] => [
  "The approval can be yours, or of another bot that manages the board.",
  `Up to ${mostOpen} open cards at the same time, and ${mostInADay} starts in 24 hours.`,
  failuresText,
];

// What the question that removes a bot says about the cards that it started.
export function removalNote(sent: Sent<BotPermissionsAnswer>): string | null {
  if (sent.kind !== "done") return "If cards that it started still wait, they will be cancelled.";
  const { isStarter, starts } = sent.answer;
  if (!isStarter || !starts.waiting) return null;
  return starts.waiting === 1 ? "1 card that it started and still waits will be cancelled." : `${starts.waiting} cards that it started and still wait will be cancelled.`;
}

export function startedByText({ bot, startedBy }: { readonly bot: { readonly id: number }; readonly startedBy?: { readonly id: number; readonly name: string } }): string | null {
  if (!startedBy) return null;
  return startedBy.id === bot.id ? "Started by itself." : `Started by ${startedBy.name}.`;
}
