export type Piece = { readonly beganAtMilliseconds: number; readonly endedAtMilliseconds: number };

export type AwayCard = {
  readonly project: number;
  readonly number: number;
  readonly title: string;
  readonly atMilliseconds: number;
  // The first sentence of the result or the reason, as plain text in one line.
  readonly text: string | null;
};

export type AwayFailure = AwayCard & { readonly kind: "failed" | "notFinished" | "interrupted" | "cameBack"; readonly endedLaterAtMilliseconds: number | null };

export type AwayStop =
  | { readonly kind: "off"; readonly sinceMilliseconds: number; readonly reason: "stopped by a bot" | "terminal closed" | "opened too often" | "not opened after a limit" | "conversation not opened" | "conversation not chosen" }
  | { readonly kind: "limit"; readonly sinceMilliseconds: number; readonly untilMilliseconds: number | null }
  // It had nothing to do for an hour or more, while another bot worked.
  | { readonly kind: "nothingToDo"; readonly sinceMilliseconds: number };

export type AwayBot = { readonly bot: number; readonly pieces: readonly Piece[]; readonly ended: readonly AwayCard[]; readonly failed: readonly AwayFailure[]; readonly stop: AwayStop | null };

export type AwayView = {
  // `endedAtMilliseconds` is null until the first action of the user. Without an absence, everything else is empty.
  readonly absence: { readonly beganAtMilliseconds: number; readonly endedAtMilliseconds: number | null } | null;
  // When the server saw the bots. Outside of these pieces it isn't known if a bot worked.
  readonly known: readonly Piece[];
  // Who stopped, who had a failure, and then who ended more cards. The page puts who waits for the user first, from the Inbox.
  readonly bots: readonly AwayBot[];
  readonly withoutWork: readonly number[];
};

// It changes when an absence ends, and then the page reads the absence again.
export type PresenceAnswer = { readonly absenceEndedAtMilliseconds: number | null };
