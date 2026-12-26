import type { CardView } from "./board.ts";
import type { Author } from "./deliveries.ts";

// Why a recorded approval waits for the user: the card changed after the message, or no key says that it is about this card.
export const waitReasons = ["cardChanged", "noKey"] as const;
export type WaitReason = (typeof waitReasons)[number];

export type UserMessage = {
  readonly id: number;
  // The same message, when the user first wrote it.
  readonly writtenAs: number;
  readonly text: string;
  readonly writtenAtMilliseconds: number;
  readonly question: { readonly id: number; readonly text: string } | null;
};

export type MessageProblem = { readonly kind: "messageNotFound" | "messageNotOfUser" | "messageNotFromPage" | "messageNotArrived" };

export type RecordedApproval = {
  readonly change: number;
  readonly recordedBy: number;
  readonly recordedAtMilliseconds: number;
  readonly message: number;
  // `thread` is the first message of the thread. Without a room, the message is in the conversation of the bot.
  readonly room: number | null;
  readonly thread: number | null;
  readonly words: string;
  readonly writtenAtMilliseconds: number;
  readonly question: { readonly message: number; readonly author: Author; readonly text: string } | null;
};

export type WaitingApproval = RecordedApproval & { readonly waitsBecause: readonly WaitReason[] };

export type RecordView = CardView & {
  readonly mayRecord: boolean;
  readonly cardPrefix: string;
  readonly message: UserMessage | MessageProblem;
  // Of the title, the details, "done when" or the approval.
  readonly changedAtMilliseconds: number;
  // The other cards that the same message already approved.
  readonly otherCards: readonly number[];
};

export type NewRecord = { readonly message: UserMessage; readonly waitsBecause: readonly WaitReason[] };

export type ListedUserMessage = { readonly id: number; readonly text: string; readonly createdAtMilliseconds: number; readonly isInThread: boolean };
