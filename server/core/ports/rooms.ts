import type { ImagesRefusal, NewImages, SentImage } from "./images.ts";
import type { Quote } from "./quotes.ts";
import type { UserRules } from "./inbox.ts";
import type { Author, Decide, DeliveryRules, DeliveryState, Reason } from "./deliveries.ts";
import type { RunRules } from "./runs.ts";

// An archived bot stays in its rooms, and isn't called there.
export type Member = { readonly bot: number; readonly name: string; readonly isArchived?: true };

export type MemberOfRoom = Member & { readonly isOn: boolean };

export type OwnRoom = { readonly name: string; readonly members: readonly MemberOfRoom[] };

export type Mention = { readonly bot: number; readonly kind: "call" | "over the limit" | "name" };

export type LastWriter = { readonly bot: number; readonly absence: "left" | "removed" | "archived" | null };

export type RoomCalls = {
  readonly mentions: readonly Mention[];
  readonly absent: { readonly bot: number; readonly because: "left" | "removed" | "archived" } | null;
  // Called by name, and archived.
  readonly archived?: readonly number[];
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
  readonly quote?: Quote | null;
  readonly images?: readonly SentImage[];
};

// The message that began a thread. `isKnown` says that the bot received it in this session.
export type FirstMessage = Pick<RoomMessage, "from" | "text" | "quote" | "images"> & { readonly isKnown: boolean };

export type RoomDelivery = {
  readonly mark: string;
  readonly room: string;
  readonly reader: string;
  readonly members: readonly { readonly name: string; readonly description: string }[];
  readonly messages: readonly RoomMessage[];
  readonly hasJustJoined: boolean;
  readonly seen: number;
  readonly first?: FirstMessage | null;
};

export type RoomText = {
  readonly text: string;
  readonly readTo: number;
  readonly answerDepth: number;
  readonly calls: readonly number[];
  readonly hasFirstMessage: boolean;
};

export type CallAgainRefusal = "turnNotFailed" | "alreadyCalledAgain" | "anotherCallOpen";

export type RoomClosing = "roomRemoved" | "leftRoom" | "joinedCall" | "notInRoom";

export type RoomAnswer = { readonly kind: "posted"; readonly text: string } | { readonly kind: "notPosted"; readonly because: Reason };

// The message that began the turn of a bot. `answerDepth` is null outside a room.
export type TurnBeginning = { readonly author: Author["kind"]; readonly isOfRun: boolean; readonly depth: number; readonly answerDepth: number | null };

export type RoomRules = {
  readonly depthInTurn: (beginning: TurnBeginning | null) => number;
  readonly isChainKnown: (beginning: TurnBeginning | null) => boolean;
  readonly callsOf: (message: NewRoomMessage) => RoomCalls;
  readonly roomTextOf: (delivery: RoomDelivery) => RoomText | null;
  readonly refusalOfCallAgain: (turn: { readonly state: DeliveryState; readonly hasCallsToBring: boolean; readonly hasOpenCall: boolean }) => CallAgainRefusal | null;
  readonly closed: (because: RoomClosing) => Decide;
  readonly answerOf: (text: string) => RoomAnswer;
  readonly refusedAnswerText: (refused: { readonly bot: string; readonly room: string; readonly problem: string }) => string;
};

export type LaterRules = { readonly most: number; readonly textOfLast: (bot: string) => string };

// filesSeenBy: the agents that open a file of a message. A bot of another one receives only the name.
export type TeamRules = DeliveryRules & { readonly rooms: RoomRules; readonly later: LaterRules; readonly user: UserRules; readonly runs: RunRules; readonly filesSeenBy?: readonly string[] };

export type Room = { readonly id: number; readonly project: number; readonly name: string; readonly members: readonly Member[] };

export type PostedMessage = { readonly message: number } & RoomCalls;

export type CalledBots = {
  readonly bots: readonly number[];
  readonly absent: { readonly name: string; readonly because: "left" | "removed" | "archived" } | null;
  readonly archived?: readonly string[];
};

export type NewUserMessage = NewImages & {
  readonly room: number;
  readonly text: string;
  readonly request: string;
  readonly expected: readonly number[];
  readonly quoted?: number | null;
};

export type NewThreadMessage = Omit<NewUserMessage, "room"> & { readonly first: number };

export type SavedUserMessage =
  | ImagesRefusal
  | { readonly kind: "saved"; readonly message: number; readonly bots: readonly number[] }
  | { readonly kind: "callsChanged"; readonly calls: CalledBots }
  | { readonly kind: "requestReused" }
  | { readonly kind: "quoteNotFound" }
  | { readonly kind: "roomNotFound" };

export type SavedThreadMessage = Exclude<SavedUserMessage, { readonly kind: "roomNotFound" }> | { readonly kind: "messageNotFound" };

export type NewBotWriting = {
  readonly session: number;
  readonly room: string;
  readonly text: string;
  readonly after: number | null;
  // In a turn that began in a thread of the room, the text goes to the thread without this.
  readonly inRoom?: boolean;
};

export type SavedBotWriting =
  | { readonly kind: "saved"; readonly message: number; readonly members: readonly MemberOfRoom[]; readonly mentions: readonly Mention[]; readonly callsUser: boolean; readonly isTurnKnown: boolean; readonly isInThread: boolean; readonly archived: readonly string[] }
  | { readonly kind: "alreadyThere"; readonly message: number; readonly createdAtMilliseconds: number; readonly isInThread: boolean }
  | { readonly kind: "sessionEnded" | "notMember" };

export type NewCall = { readonly kind: "called" | "joinedWaitingCall"; readonly delivery: number };

export interface RoomStore {
  rooms(project: number): readonly Room[];
  createRoom(room: { readonly project: number; readonly name: string; readonly members: readonly number[] }, nowMilliseconds: number): { readonly kind: "created"; readonly id: number } | { readonly kind: "projectNotFound" | "invalidName" | "nameTaken" | "botNotFound" | "botArchived" };
  renameRoom(room: number, name: string): "renamed" | "invalidName" | "nameTaken" | "notFound";
  removeRoom(room: number, nowMilliseconds: number): "removed" | "notFound";
  addMember(room: number, bot: number): "added" | "alreadyMember" | "roomNotFound" | "botNotFound" | "botArchived";
  removeMember(room: number, bot: number, nowMilliseconds: number): "removed" | "notFound";
  callsIn(room: number, text: string): CalledBots | null;
  saveMessage(message: NewUserMessage, nowMilliseconds: number): SavedUserMessage;
  callsInThread(first: number, text: string): CalledBots | null;
  saveInThread(message: NewThreadMessage, nowMilliseconds: number): SavedThreadMessage;
  roomsOf(session: number): readonly OwnRoom[] | null;
  writeAsBot(writing: NewBotWriting, nowMilliseconds: number): SavedBotWriting;
  callAgain(delivery: number, nowMilliseconds: number): NewCall | { readonly kind: CallAgainRefusal | "notMember" | "notFound" | "botArchived" };
  callOverLimit(message: number, bot: number, nowMilliseconds: number): NewCall | { readonly kind: "alreadyCalled" | "notMember" | "notFound" | "botArchived" };
}
