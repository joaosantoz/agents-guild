import type { PresenceAnswer } from "../../contract/away.ts";

export const betweenActions = 60_000;
const afterFailure = 10_000;

type Options = { readonly send: () => Promise<PresenceAnswer | null>; readonly now: () => number; readonly onAnswer: (answer: PresenceAnswer) => void };

// The server learns only that the user acted, at most once a minute, and never what they did.
export function createPresence({ send, now, onAnswer }: Options): () => Promise<void> {
  let nextAt = 0;
  let sentAt = 0;
  let isSending = false;

  return async () => {
    const time = now();
    // A clock that went back doesn't stop the page for hours.
    if (isSending || (time < nextAt && time >= sentAt)) return;
    [sentAt, nextAt, isSending] = [time, time + betweenActions, true];
    const answer = await send();
    isSending = false;
    if (answer) return onAnswer(answer);
    nextAt = time + afterFailure;
  };
}
