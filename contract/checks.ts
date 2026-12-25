export type CheckView = {
  readonly id: number;
  readonly command: string;
  readonly folder: string;
  readonly createdAtMilliseconds: number;
  readonly state: "ready" | "notConfirmed" | "folderChanged";
};

export type CheckPlaceView = { readonly kind: "folder"; readonly folder: string; readonly identity: string; readonly touchesTeamData: boolean; readonly path: string } | { readonly kind: "noBot" | "folderNotFound" };

export type CheckAnswer = { readonly check: CheckView | null; readonly place: CheckPlaceView };

export type SaveCheckRequest = { readonly command: string; readonly folderIdentity: string; readonly seen: number | null; readonly isTeamDataConfirmed: boolean };

export type RemoveCheckRequest = { readonly seen: number };
