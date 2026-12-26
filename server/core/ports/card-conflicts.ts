import type { CardKey } from "./board.ts";

// A card in Doing whose run is open and has begun.
export type CardInWork = { readonly card: number; readonly project: number; readonly key: string; readonly run: number; readonly bot: number; readonly botName: string; readonly startedAtMilliseconds: number };

export type ConflictFile = { readonly name: string; readonly isLasting: boolean };
// "files" is null when this look couldn't tell, so a notice that exists stays as it is.
export type SeenPair = { readonly one: CardInWork; readonly other: CardInWork; readonly files: readonly ConflictFile[] | null };

export type SavedConflict = { readonly files: readonly string[]; readonly toldFiles: readonly string[]; readonly toldAtMilliseconds: number; readonly isOfTheseRuns: boolean; readonly isOpen: boolean };
export type ConflictDecision = { readonly files: readonly string[]; readonly toldFiles: readonly string[]; readonly message: { readonly bot: number; readonly text: string } | null };

export type CardConflict = { readonly card: number; readonly bot: number; readonly files: readonly string[]; readonly sinceMilliseconds: number };

export interface CardConflictStore {
  cardsInWork(): readonly CardInWork[];
  hasOpen(): boolean;
  // One transaction for the notices and their messages. A pair that isn't in the list, or whose run ended meanwhile, has no conflict.
  save(pairs: readonly SeenPair[], decide: (pair: SeenPair, saved: SavedConflict | null) => ConflictDecision | null, nowMilliseconds: number): { readonly isChanged: boolean; readonly isTold: boolean };
}

export type ConflictsOfCard = (key: CardKey) => readonly CardConflict[];
