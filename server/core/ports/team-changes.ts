import type { OrderBot } from "./bot-orders.ts";

// The newest change of a bot that the user can still undo. "before" is text of the user, so it goes only to the page.
export type DescriptionChange = { readonly id: number; readonly bot: number; readonly author: OrderBot; readonly before: string; readonly atMilliseconds: number };

export type BotRole = { readonly name: string; readonly description: string; readonly version: number; readonly isCaller: boolean };

// The author is the bot of the session, and never a name that somebody gives.
export type DescribeAsBot = { readonly session: number; readonly name: string; readonly version: number; readonly description: string };

type DescribeRefusal = "callerNotFound" | "mayNotOrganize" | "notFound" | "beingRemoved" | "changed" | "sameDescription" | "descriptionTooLong";
export type DescribedAsBot = { readonly kind: "described"; readonly version: number } | { readonly kind: DescribeRefusal };

export type Undone = "undone" | "notFound" | "changed";

export interface TeamChangeStore {
  // Null when the session ended.
  rolesFor(session: number): readonly BotRole[] | null;
  // Without a version, the text of the user replaces any other.
  describeBot(id: number, description: string, version: number | null, nowMilliseconds: number): "described" | "descriptionTooLong" | "notFound" | "changed";
  describeAsBot(request: DescribeAsBot, nowMilliseconds: number): DescribedAsBot;
  descriptionChanges(): readonly DescriptionChange[];
  undoChange(change: number, version: number, nowMilliseconds: number): Undone;
}
