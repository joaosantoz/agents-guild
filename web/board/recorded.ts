import type { CardAuthor, CardDetailsView, RecordedApprovalView } from "../../contract/board.ts";
import { type Names, authorName } from "./text.ts";

type Waiting = NonNullable<CardDetailsView["waitingApproval"]>;
type Place = Pick<RecordedApprovalView, "room" | "thread" | "recordedBy" | "message">;
export type MessagePlace = { readonly kind: "bot"; readonly bot: number; readonly message: number } | { readonly kind: "room"; readonly room: number; readonly thread: number | null; readonly message: number };

export const appChecks = "The app checks who wrote this and where, not what it means.";
export const noQuestion = "There was no question before it.";
export const notWaitingAnymore = "This approval doesn't wait for you anymore. The card shows what is there now.";

// Null when the conversation or the room isn't in the page anymore.
export function placeOf({ room, thread, recordedBy, message }: Place, { bots, rooms }: { readonly bots: readonly { readonly id: number }[]; readonly rooms: readonly { readonly id: number }[] }): MessagePlace | null {
  if (room === null) return bots.some(({ id }) => id === recordedBy) ? { kind: "bot", bot: recordedBy, message } : null;
  return rooms.some(({ id }) => id === room) ? { kind: "room", room, thread, message } : null;
}

export const approverName = (author: CardAuthor, botName: Names): string => (author.kind === "user" ? "you" : authorName(author, botName));

export const approvedText = (approval: { readonly author: CardAuthor } | null, botName: Names): string => {
  if (!approval) return "Not approved.";
  return `Approved by ${approverName(approval.author, botName)}.`;
};

// A question is often the end of a long answer.
export function endOf(text: string): { readonly end: string; readonly hasMore: boolean } {
  const whole = text.trim();
  const end = whole.split(/\n[^\S\n]*\n/).at(-1)?.trimStart() ?? whole;
  return { end, hasMore: end.length < whole.length };
}

export const waitTexts = (waitsBecause: Waiting["waitsBecause"], key: string): readonly string[] => [
  ...(waitsBecause.includes("cardChanged") ? ["The card changed after you wrote this."] : []),
  ...(waitsBecause.includes("noKey") ? [`It isn't sure that you wrote about ${key}.`] : []),
];

export const recorderQuestion = (name: string, project: string) => ({
  title: `Let ${name} record your approvals?`,
  text: `When you approve a card of ${project} in a chat, it will be able to write that on the card.`,
  points: [
    `The app copies your words, the question and the date. ${name} can't write them.`,
    'The app checks who wrote them and where, not what they mean. A "no" can be recorded as a yes, and you can take it back on the card.',
    `${name} can't start a card with an approval that it recorded. Another bot can.`,
  ],
});

export const recorderText = (isRecorder: boolean): string => (isRecorder ? "Only from what you wrote to it, or in a room where it is." : "It can't write on a card that you approved it.");
export const recorderTakenBackText = "Taken back. What it recorded stays.";
