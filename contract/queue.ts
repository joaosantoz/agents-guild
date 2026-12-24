export type WaitReason =
  | { readonly kind: "paused" | "botOff" | "botStarting" | "inAnotherTurn" | "working" | "questionOpen" | "unknownStatus" | "twoFailedTurns" | "inLine" | "roomsWithoutAnswers" }
  | { readonly kind: "boxMayHaveText"; readonly because: BoxHeld }
  | { readonly kind: "terminal"; readonly because: "unreachable" | "notStartedAsAgent" | "ownedByAnotherServer" | "outlivesItsProgram" | "programNotRunning" | "unknown" | "anotherTerminal" }
  | { readonly kind: "tooEarly" | "limitOfPair"; readonly untilMilliseconds: number }
  | { readonly kind: "pairHeld"; readonly sinceMilliseconds: number };

export type BoxHeld = "stopped" | "typed text" | "unconfirmed message";

export type WayOut = "cancel" | "newTerminal";

export type OpenDelivery = {
  readonly id: number;
  readonly message: number;
  readonly author: { readonly kind: "user" | "app" } | { readonly kind: "bot"; readonly name: string };
  readonly roomName: string | null;
  readonly text: string;
  readonly createdAtMilliseconds: number;
  readonly state: "waiting" | "sending" | "arrived" | "unconfirmed";
  readonly waitsBecause: WaitReason | null;
  readonly reason: string | null;
  readonly tries: number;
  readonly nextTryAtMilliseconds: number | null;
  readonly waysOut: readonly WayOut[];
};

export type HeldBox = {
  readonly because: BoxHeld;
  readonly address: string;
  readonly createdAtMilliseconds: number;
  readonly seen: string;
};

export type BotQueue = {
  readonly bot: number;
  readonly waiting: number;
  readonly deliveries: readonly OpenDelivery[];
  readonly box: HeldBox | null;
};

export type TeamPause = {
  readonly sinceMilliseconds: number;
  readonly because: "user" | "firstStart";
  readonly willGoOut: number;
};

export type QueueView = { readonly pause: TeamPause | null; readonly bots: readonly BotQueue[] };

export type NewMessageRequest = { readonly request: string; readonly project: number; readonly to: readonly number[]; readonly text: string };

export type SavedMessageAnswer = { readonly message: number };

export type EmptyBoxRequest = Pick<HeldBox, "address" | "createdAtMilliseconds" | "seen">;
