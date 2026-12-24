import type { NewMessageRequest } from "../../contract/queue.ts";
import type { ErrorAnswer } from "../../contract/requests.ts";
import type { Ask } from "../connection.ts";

export type Letter =
  | { readonly kind: "writing" | "sending" | "saved" | "unknown" }
  | { readonly kind: "refused"; readonly reason: string };

type Receiver = { readonly id: number; readonly project: number };

async function answerTo(ask: Ask, request: NewMessageRequest): Promise<Letter> {
  try {
    const response = await ask("/api/team/messages", request);
    if (response.ok) return { kind: "saved" };
    if (response.status >= 500) return { kind: "unknown" };
    const { error } = (await response.json()) as ErrorAnswer;
    return { kind: "refused", reason: error.message };
  } catch {
    return { kind: "unknown" };
  }
}

export function createLetter(ask: Ask, { id, project }: Receiver, newId: () => string, onLetter: (letter: Letter) => void) {
  let letter: Letter = { kind: "writing" };
  let request: NewMessageRequest | null = null;

  const show = (next: Letter) => {
    letter = next;
    onLetter(next);
  };

  return {
    send: async (text: string): Promise<void> => {
      if (letter.kind === "sending" || !text.trim()) return;
      request = letter.kind === "unknown" && request ? request : { request: newId(), project, to: [id], text };
      show({ kind: "sending" });
      show(await answerTo(ask, request));
    },
    writeAnother: (): void => {
      if (letter.kind === "unknown") show({ kind: "writing" });
    },
  };
}

const texts: Readonly<Record<Exclude<Letter["kind"], "refused">, string>> = {
  writing: "",
  sending: "Saving…",
  saved: "Saved. The app sends it when the bot can receive it.",
  unknown: "The server didn't confirm it, so the page doesn't know if the message was saved. Try again: this message is saved only once.",
};

export const letterText = (letter: Letter): string => (letter.kind === "refused" ? `${letter.reason} Nothing was saved.` : texts[letter.kind]);
