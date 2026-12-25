export const longestStopReason = 500;

// The name is the one of now, or the last one of a bot that was removed.
export type OrderBot = { readonly bot: number; readonly name: string };

export type StoppedBy = OrderBot & { readonly order: number; readonly reason: string; readonly atMilliseconds: number };

export type BotOrder = { readonly id: number; readonly kind: "start" | "stop"; readonly author: OrderBot; readonly reason: string | null; readonly atMilliseconds: number };

// The last thing that a bot did to another one.
export type LastOrder = { readonly kind: BotOrder["kind"]; readonly on: OrderBot; readonly atMilliseconds: number };

// Of the messages that wait in the queue of a bot: one of a card counts as the card, and one of a room as the room.
export type WaitingFor = { readonly cards: number; readonly messages: number; readonly rooms: number };

// The author is the bot of the session, and never a name that somebody gives.
export type BotStop = { readonly session: number; readonly bot: number; readonly reason: string };

export type BotStopRefusal = { readonly kind: "callerNotFound" | "mayNotStop" | "notFound" | "itself" | "beingRemoved" | "alreadyOff" | "modelChanging" };

// "changed": the bot is on, or this order is no longer what turned it off.
export type KeptOff = "kept" | "notFound" | "beingRemoved" | "changed";

export type OperatorChange = "changed" | "notFound" | "botBeingRemoved";
