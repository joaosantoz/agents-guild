import type { CardKey } from "./board.ts";

export type SavedCheck = {
  readonly id: number;
  readonly command: string;
  readonly folder: string;
  readonly folderIdentity: string;
  readonly allowsWorktree: boolean;
  readonly isOfThisTeam: boolean;
  readonly createdAtMilliseconds: number;
};

export type NewCheck = Pick<SavedCheck, "command" | "folder" | "folderIdentity" | "allowsWorktree">;

export interface CheckStore {
  save(key: CardKey, seen: number | null, check: NewCheck | null, nowMilliseconds: number): "saved" | "cardNotFound" | "checkChanged";
}
