export type RoomCallsRequest = { readonly text: string };

export type RoomCallsAnswer = {
  readonly bots: readonly number[];
  readonly absent: { readonly name: string; readonly because: "left" | "removed" } | null;
};

export type RoomMessageRequest = { readonly id: string; readonly text: string; readonly bots: readonly number[] };

export type RoomMessageAnswer = { readonly message: number; readonly bots: readonly number[] };

export type CallsChangedAnswer = {
  readonly error: { readonly code: "calls_changed"; readonly message: string };
  readonly calls: RoomCallsAnswer;
};

export type CallOverLimitRequest = { readonly bot: number };

export type RoomCallAnswer = { readonly kind: "called" | "joinedWaitingCall" | "alreadyCalled" };
