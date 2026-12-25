import type { ShownQuote } from "./quotes.ts";

export type ConversationAuthor = { readonly kind: "user" | "app" } | { readonly kind: "bot"; readonly bot: number; readonly name: string };

export type SentState = "waiting" | "sending" | "arrived" | "unconfirmed" | "finished" | "failed" | "interrupted" | "cancelled";

type Common = { readonly id: string; readonly atMilliseconds: number };
// The user cancelled the wait for a limit of the agent, so the app doesn't go on with the message.
type OfDelivery = { readonly delivery: number; readonly state: SentState; readonly waitCancelledAtMilliseconds?: number };
type Written = Common & { readonly text: string; readonly cutFrom: number | null };

export type ConversationEntry =
  | (Written & OfDelivery & { readonly kind: "message"; readonly author: ConversationAuthor; readonly message: number | null; readonly quote: ShownQuote | null })
  | (Written & OfDelivery & { readonly kind: "room"; readonly room: number; readonly roomName: string })
  | (Written & { readonly kind: "typed" })
  | (Written & { readonly kind: "reply"; readonly message: number | null })
  | (Common & { readonly kind: "step"; readonly title: string })
  | (Common & { readonly kind: "ended"; readonly how: "complete" | "interrupted" | "failed"; readonly reason: string | null });

export type ConversationAnswer = {
  readonly entries: readonly ConversationEntry[];
  readonly older: string | null;
  readonly newer: string | null;
  readonly hasNewer: boolean;
  readonly startsAgain: boolean;
};
