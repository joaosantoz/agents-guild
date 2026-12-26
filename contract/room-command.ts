export type RoomAction =
  | { readonly kind: "listRooms" }
  | { readonly kind: "writeInRoom"; readonly room: string; readonly text: string; readonly after: number | null; readonly inRoom?: true };

export type RoomMember = { readonly name: string; readonly isOn: boolean };

export type RoomAnswer =
  | { readonly kind: "ownRooms"; readonly rooms: readonly { readonly name: string; readonly members: readonly RoomMember[] }[] }
  | {
      readonly kind: "writtenInRoom";
      readonly message: number;
      readonly isInThread: boolean;
      readonly called: readonly RoomMember[];
      readonly callsUser: boolean;
      readonly notCalled: { readonly names: readonly string[]; readonly because: "limit" | "unknownTurn" } | null;
      // Named in the text and not called, because these bots are archived.
      readonly archived?: readonly string[];
      readonly namesEveryone: boolean;
    }
  | { readonly kind: "alreadyInRoom"; readonly message: number; readonly createdAtMilliseconds: number; readonly isInThread: boolean };
