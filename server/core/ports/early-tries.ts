import type { EarlyPlace } from "./conversations.ts";
import type { Session } from "./terminals.ts";

// A message of the user that was sent while the bot worked on another delivery, `joined`. Its delivery waits until the conversation says what happened to it.
export type EarlyTry = {
  readonly mark: string;
  readonly session: number;
  readonly joined: number;
  readonly sendingAtMilliseconds: number;
  // The agent received it in the turn of `joined`, so both end together.
  readonly enteredAtMilliseconds: number | null;
  // The session still has the conversation in which it was sent.
  readonly isInConversation: boolean;
  // The one in which it was sent, and the one that the session has now if it is another.
  readonly conversations: readonly string[];
  // The terminal of the session, also when the session is over.
  readonly terminal: Session | null;
  readonly isSessionOver: boolean;
};

// `place` is what the conversation of the try says. When the session has another one now, it is what either of them says. "ended" only with proof. A terminal that `hc` doesn't find is "unknown".
export type EarlyReading = {
  readonly place: { readonly kind: EarlyPlace["kind"] };
  readonly terminal: { readonly kind: "ended" | "working" | "unknown" } | { readonly kind: "idle"; readonly sinceMilliseconds: number };
};

export type EarlyOutcome = "entered" | "began a turn" | "refused" | "never entered" | "not known" | "other conversation" | "bot removed" | "restored";
