export type CheckView = {
  readonly id: number;
  readonly command: string;
  readonly folder: string;
  readonly allowsWorktree: boolean;
  readonly createdAtMilliseconds: number;
  readonly state: "ready" | "notConfirmed" | "folderChanged";
};

export type CheckPlaceView = { readonly kind: "folder"; readonly folder: string; readonly identity: string; readonly touchesTeamData: boolean; readonly isRepository: boolean; readonly path: string } | { readonly kind: "noBot" | "folderNotFound" };

export type CheckAnswer = { readonly check: CheckView | null; readonly place: CheckPlaceView };

export type SaveCheckRequest = { readonly command: string; readonly folderIdentity: string; readonly seen: number | null; readonly isTeamDataConfirmed: boolean; readonly allowsWorktree: boolean };

export const mostCheckFailures = 4;

export type RunCheckRequest = { readonly version: number; readonly check: number };

export type StopCheckRequest = { readonly run: number };

export type RemoveCheckRequest = { readonly seen: number };
