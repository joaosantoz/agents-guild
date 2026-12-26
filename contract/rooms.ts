import type { NewFile, ShownFile } from "./attached-files.ts";
import type { ShownImage } from "./images.ts";
import type { ShownQuote } from "./quotes.ts";
import type { BackgroundWorkView } from "./team.ts";

export type RoomCallsRequest = { readonly text: string };

export type RoomCallsAnswer = {
  readonly bots: readonly number[];
  readonly absent: { readonly name: string; readonly because: "left" | "removed" | "archived" } | null;
  // Names in the text that call nobody, because these bots are archived.
  readonly archived?: readonly string[];
};

export type RoomMessageRequest = { readonly id: string; readonly text: string; readonly bots: readonly number[]; readonly quoted?: number | null; readonly images?: readonly string[]; readonly files?: readonly NewFile[] };

export type RoomMessageAnswer = { readonly message: number; readonly bots: readonly number[] };

export type CallsChangedAnswer = {
  readonly error: { readonly code: "calls_changed"; readonly message: string };
  readonly calls: RoomCallsAnswer;
};

export type CallOverLimitRequest = { readonly bot: number };

export type RoomCallAnswer = { readonly kind: "called" | "joinedWaitingCall" | "alreadyCalled" };

export type RoomCallState = "waiting" | "sending" | "arrived" | "unconfirmed" | "finished" | "failed" | "interrupted" | "cancelled";

type CallReason = { readonly reason: string | null; readonly detail: string | null };

export type RoomTurnView = { readonly bot: number; readonly message: number } & (
  | { readonly kind: "answering"; readonly untilMilliseconds: number | null }
  | { readonly kind: "next"; readonly untilMilliseconds: number }
  | { readonly kind: "waits"; readonly for: number | null; readonly untilMilliseconds: number | null }
  | { readonly kind: "passed"; readonly because: "botOff" | "botHeld" | "inAnotherTurn" | "questionOpen" | "noAnswer" }
);

type OpenCallView = CallReason & { readonly bot: number; readonly delivery: number; readonly message: number; readonly state: RoomCallState; readonly waitingMessages: number };

// The beginning of a message, in one line of up to 200 characters. A message without text says what it has, such as `Image`, `3 images` or `1 image and 2 files`. The text is empty when it has only characters that don't show.
export type RoomLastLine = Pick<RoomMessageView, "author" | "atMilliseconds" | "text">;

// `lastLine` is of the message `lastMessage`, or null in a room without messages. `first` is the first message of a thread. `lastThreadMessage` is the newest in all the threads of the room, or 0. `openThreads` has only the threads with an open call.
export type RoomView = {
  readonly id: number;
  readonly project: number;
  readonly name: string;
  readonly members: readonly number[];
  readonly lastMessage: number;
  readonly lastLine: RoomLastLine | null;
  readonly lastCall: number;
  readonly openCalls: readonly OpenCallView[];
  readonly turns: readonly RoomTurnView[];
  readonly lastThreadMessage: number;
  readonly openThreads: readonly { readonly first: number; readonly openCalls: readonly OpenCallView[]; readonly turns: readonly RoomTurnView[] }[];
};

export type RoomCallView = CallReason & {
  readonly bot: number;
  readonly name: string;
  readonly kind: "call" | "over the limit";
  readonly delivery: number | null;
  readonly state: RoomCallState | null;
};

export type RoomMessageView = {
  readonly id: number;
  readonly atMilliseconds: number;
  readonly author: { readonly kind: "user" | "app"; readonly name: null } | { readonly kind: "bot"; readonly bot: number; readonly name: string };
  readonly text: string;
  readonly quote: ShownQuote | null;
  readonly images?: readonly ShownImage[];
  readonly files?: readonly ShownFile[];
  readonly isContinuation: boolean;
  readonly isLastContinuation: boolean;
  readonly calls: readonly RoomCallView[];
  readonly leftWork: readonly (BackgroundWorkView & { readonly key: string })[];
  // Only a message of a room can have one. `messages` leaves out the ones of the app, and `lastMessage` has them too.
  readonly thread: { readonly messages: number; readonly lastMessage: number; readonly lastAtMilliseconds: number } | null;
};

export type RoomMessagesAnswer = { readonly messages: readonly RoomMessageView[]; readonly hasMore: boolean };

export type ThreadMessagesAnswer = RoomMessagesAnswer & { readonly first: RoomMessageView };

export type NewRoomRequest = { readonly project: number; readonly name: string; readonly members: readonly number[] };

export type NewRoomAnswer = { readonly id: number };
