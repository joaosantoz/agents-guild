export const longestStopReason = 500;

// The name is the one of now, or the last one of a bot that was removed.
export type OrderBot = { readonly bot: number; readonly name: string };

export type StoppedBy = OrderBot & { readonly order: number; readonly reason: string; readonly atMilliseconds: number };

export type BotOrder = { readonly id: number; readonly kind: "start" | "stop"; readonly author: OrderBot; readonly reason: string | null; readonly atMilliseconds: number };

// The author is the bot of the session, and never a name that somebody gives.
export type BotStop = { readonly session: number; readonly bot: number; readonly reason: string };

export type BotStopRefusal = { readonly kind: "callerNotFound" | "mayNotStop" | "notFound" | "itself" | "beingRemoved" | "alreadyOff" | "modelChanging" };

export type OperatorChange = "changed" | "notFound" | "botBeingRemoved";
