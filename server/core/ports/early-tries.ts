// A message of the user that was sent while the bot worked on another delivery, `joined`. Its delivery waits until the conversation says what happened to it.
export type EarlyTry = {
  readonly mark: string;
  readonly session: number;
  readonly joined: number;
  readonly sendingAtMilliseconds: number;
  // The agent received it in the turn of `joined`, so both end together.
  readonly enteredAtMilliseconds: number | null;
};

// What the whole conversation says about the mark. A conversation that can't be read to its end is an error, and never one of these.
export type EarlyPlace = { readonly kind: "enteredTurn" } | { readonly kind: "beganTurn" } | { readonly kind: "waitsInAgent" } | { readonly kind: "notFound" };

// "ended" only with proof. A terminal that `hc` doesn't find is "unknown".
export type EarlyReading = {
  readonly place: EarlyPlace;
  readonly terminal: { readonly kind: "ended" | "working" | "unknown" } | { readonly kind: "idle"; readonly sinceMilliseconds: number };
};

export type EarlyOutcome = "entered" | "began a turn" | "refused" | "never entered" | "not known" | "other conversation" | "bot removed" | "restored";
