import type { ConversationEntry, Receiver, SentState } from "../../contract/conversation.ts";
import type { ShownQuote } from "../../contract/quotes.ts";
import type { OpenDelivery } from "../../contract/queue.ts";
import { readFormatted } from "../formatted/blocks.ts";
import { cancelledWait } from "../limits/text.ts";
import type { Target } from "./target.ts";

export type Other = { readonly bot: number; readonly name: string; readonly target: Target };
// A message that this bot sent to other bots, or that another one sent to it. `writer` has the files that the text names.
export type Between = {
  readonly kind: "between";
  readonly id: string;
  readonly way: "To" | "From";
  readonly others: readonly Other[];
  readonly writer: { readonly bot: number; readonly name: string } | null;
  readonly atMilliseconds: number;
  readonly text: string;
  readonly cut: string | null;
  readonly states: readonly string[];
  // One for each bot that it was sent to. A wait that the user cancelled is a cancelled one.
  readonly marks: readonly SentState[];
  readonly message: number | null;
  readonly quote: ShownQuote | null;
};

type Sent = Extract<ConversationEntry, { readonly kind: "sent" }>;

export const stateNames: Readonly<Record<SentState, string | null>> = {
  waiting: "Waiting to be sent",
  sending: "Being sent",
  arrived: null,
  unconfirmed: "Not confirmed",
  finished: null,
  failed: "Failed",
  interrupted: "Interrupted",
  cancelled: "Cancelled",
};

export const cutText = (cutFrom: number | null): string | null => (cutFrom === null ? null : `Only the start is shown: the whole text has ${cutFrom.toLocaleString("en")} characters.`);

function stateOf({ state, reason, name, waitCancelledAtMilliseconds: cancelledAt }: Receiver, now: number): string | null {
  if (cancelledAt !== undefined) {
    const { state: text, note } = cancelledWait(cancelledAt, name, now);
    return `${text}. ${note}`;
  }
  // It passes in a moment.
  if (state === "sending") return null;
  return state === "failed" ? `Failed.${reason ? ` ${reason}` : ""}` : stateNames[state];
}

export const markOf = ({ state, waitCancelledAtMilliseconds: cancelledAt }: Pick<Receiver, "state" | "waitCancelledAtMilliseconds">): SentState => (cancelledAt === undefined ? state : "cancelled");

export function sentOf({ id, atMilliseconds, text, cutFrom, to }: Sent, now: number): Between {
  const states = to.flatMap((receiver) => {
    const state = stateOf(receiver, now);
    if (state === null) return [];
    return [to.length === 1 ? state : `${receiver.name}: ${state}`];
  });
  const others = to.map(({ bot, name, delivery }): Other => ({ bot, name, target: { delivery, what: "message" } }));
  return { kind: "between", id, way: "To", others, writer: null, atMilliseconds, text, cut: cutText(cutFrom), states, marks: to.map(markOf), message: null, quote: null };
}

type Received = Pick<Between, "id" | "atMilliseconds" | "text" | "cut" | "states" | "marks" | "message" | "quote"> & { readonly delivery: number; readonly author: { readonly bot: number; readonly name: string } };

// The author has it by the number of the message, because one that is sent again has another delivery.
export function receivedOf({ delivery, author: { bot, name }, ...rest }: Received): Between {
  const target: Target = { delivery, what: "message", ...(rest.message === null ? {} : { message: rest.message }) };
  return { ...rest, kind: "between", way: "From", others: [{ bot, name, target }], writer: { bot, name } };
}

export function waitingOf({ id, author, roomName, createdAtMilliseconds, message }: OpenDelivery, text: string): Between | null {
  if (author.kind !== "bot" || roomName !== null) return null;
  return receivedOf({ id: `delivery-${id}`, atMilliseconds: createdAtMilliseconds, text, cut: null, states: [], marks: [], message, quote: null, delivery: id, author });
}

export const namesText = (names: readonly string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

const longestPlain = 1000;

// The two lines have only words, so a format, a new line or a path is seen only in the whole text.
export function hasMoreThanWords(text: string): boolean {
  if (text.length > longestPlain) return true;
  const blocks = readFormatted(text.trim(), true);
  if (blocks?.length === 0) return false;
  const [first, second] = blocks ?? [];
  return first?.kind !== "paragraph" || second !== undefined || first.parts.some((part) => part.kind !== "text" || part.text.includes("\n"));
}
