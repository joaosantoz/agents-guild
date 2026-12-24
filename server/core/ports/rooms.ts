import type { Author, Decide, DeliveryRules, DeliveryState } from "./deliveries.ts";

export type Member = { readonly bot: number; readonly name: string };

export type Mention = { readonly bot: number; readonly kind: "call" | "over the limit" | "name" };

export type LastWriter = { readonly bot: number; readonly absence: "left" | "removed" | null };

export type RoomCalls = {
  readonly mentions: readonly Mention[];
  readonly absent: { readonly bot: number; readonly because: "left" | "removed" } | null;
};

export type NewRoomMessage = {
  readonly author: Author;
  readonly text: string;
  readonly depth: number;
  readonly members: readonly Member[];
  readonly lastWriter: LastWriter | null;
};

export type RoomMessage = {
  readonly id: number;
  readonly from: string;
  readonly isOwn: boolean;
  readonly callsReader: boolean;
  readonly mayBeRepeated: boolean;
  readonly depth: number;
  readonly text: string;
};

export type RoomDelivery = {
  readonly mark: string;
  readonly room: string;
  readonly reader: string;
  readonly members: readonly { readonly name: string; readonly description: string }[];
  readonly messages: readonly RoomMessage[];
  readonly hasJustJoined: boolean;
  readonly seen: number;
  readonly call: number;
};

export type RoomText = {
  readonly text: string;
  readonly readTo: number;
  readonly answerDepth: number;
  readonly hasMoreCalls: boolean;
};

export type CallAgainRefusal = "turnNotFailed" | "anotherCallOpen";

export type RoomClosing = "roomRemoved" | "leftRoom" | "joinedCall" | "notInRoom";

export type RoomRules = {
  readonly callsOf: (message: NewRoomMessage) => RoomCalls;
  readonly roomTextOf: (delivery: RoomDelivery) => RoomText | null;
  readonly refusalOfCallAgain: (state: DeliveryState, hasOpenCall: boolean) => CallAgainRefusal | null;
  readonly closed: (because: RoomClosing) => Decide;
};

export type TeamRules = DeliveryRules & { readonly rooms: RoomRules };

export type Room = { readonly id: number; readonly project: number; readonly name: string; readonly members: readonly Member[] };

export type SavedRoomMessage = { readonly kind: "saved"; readonly message: number } & RoomCalls;

export type NewCall = { readonly kind: "called" | "joinedWaitingCall"; readonly delivery: number };

export interface RoomStore {
  rooms(project: number): readonly Room[];
  createRoom(room: { readonly project: number; readonly name: string; readonly members: readonly number[] }, nowMilliseconds: number): { readonly kind: "created"; readonly id: number } | { readonly kind: "projectNotFound" | "invalidName" | "nameTaken" | "botNotFound" };
  renameRoom(room: number, name: string): "renamed" | "invalidName" | "nameTaken" | "notFound";
  removeRoom(room: number, nowMilliseconds: number): "removed" | "notFound";
  addMember(room: number, bot: number): "added" | "alreadyMember" | "roomNotFound" | "botNotFound";
  removeMember(room: number, bot: number, nowMilliseconds: number): "removed" | "notFound";
  saveMessage(message: { readonly room: number; readonly text: string }, nowMilliseconds: number): SavedRoomMessage | { readonly kind: "roomNotFound" };
  callAgain(delivery: number): NewCall | { readonly kind: CallAgainRefusal | "alreadyCalledAgain" | "notMember" | "notFound" };
  callOverLimit(message: number, bot: number): NewCall | { readonly kind: "alreadyCalled" | "anotherCallOpen" | "notMember" | "notFound" };
}
