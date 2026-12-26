export type Piece = { readonly beganAtMilliseconds: number; readonly endedAtMilliseconds: number };
export type Absence = { readonly beganAtMilliseconds: number; readonly endedAtMilliseconds: number };
export type Presence = { readonly lastActionAtMilliseconds: number; readonly absence: Absence | null };

// `bot` is null in the pieces of the server itself.
export type PieceOwner = number | null;

export type HoursStore = {
  // Extends the pieces to this moment, begins others in it, and gives the ids of the new ones in the same order.
  readonly save: (extended: readonly number[], begun: readonly PieceOwner[], nowMilliseconds: number) => readonly number[];
  readonly removeBefore: (milliseconds: number) => void;
};

export type EndedRun = {
  readonly kind: "done" | "failed" | "notFinished" | "interrupted" | "cameBack";
  readonly bot: number;
  readonly card: number;
  readonly project: number;
  readonly number: number;
  readonly title: string;
  readonly text: string | null;
  readonly atMilliseconds: number;
  readonly endedLaterAtMilliseconds: number | null;
};

export type AwayStore = {
  readonly presence: () => Presence | null;
  readonly savePresence: (decide: (before: Presence | null) => Presence) => Presence;
  readonly pieces: (from: number, to: number) => readonly (Piece & { readonly bot: PieceOwner })[];
  readonly runs: (from: number, to: number) => readonly EndedRun[];
  readonly bots: (to: number) => readonly number[];
  readonly archived: () => ReadonlySet<number>;
  // A card or a message that was open at that moment.
  readonly hadWork: (bot: number, milliseconds: number) => boolean;
};
