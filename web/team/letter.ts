import type { NewMessageRequest } from "../../contract/queue.ts";
import type { ErrorAnswer } from "../../contract/requests.ts";
import type { Ask } from "../connection.ts";
import type { KeptDraft } from "../drafts.ts";
import type { DraftImage } from "../images/attached.ts";
import type { Quoted } from "../quote.ts";
import { type After, createSaving, lostText } from "../saving.ts";

export type Letter =
  | { readonly kind: "writing" | "saved" }
  // It is said only when it takes long, because the line below the field moves the field.
  | { readonly kind: "sending"; readonly isLong: boolean }
  | { readonly kind: "unknown"; readonly reason: string | null }
  | { readonly kind: "refused"; readonly reason: string };

type Receiver = { readonly id: number; readonly project: number };

const unknown = { kind: "unknown", reason: null } as const;
const provesNothingSaved = (code: string): boolean => code === "bot_not_found" || code === "quote_not_found" || code === "invalid_text";

async function answerTo(ask: Ask, request: NewMessageRequest, isInDoubt: boolean): Promise<Letter> {
  try {
    const response = await ask("/api/team/messages", request);
    if (response.ok) return { kind: "saved" };
    if (response.status >= 500) return unknown;
    const { error } = (await response.json()) as ErrorAnswer;
    return { kind: isInDoubt && !provesNothingSaved(error.code) ? "unknown" : "refused", reason: error.message };
  } catch {
    return unknown;
  }
}

export function createLetter(ask: Ask, { id, project }: Receiver, draft: KeptDraft, newId: () => string, onLetter: (letter: Letter) => void, after?: After) {
  const { first } = draft;
  let quote = first.quote ?? null;
  let images = first.images ?? [];
  const requestOf = (key: string, text: string): NewMessageRequest => ({ request: key, project, to: [id], text, quoted: quote?.message ?? null, ...(images.length && { images: images.map((image) => image.id) }) });
  let request: NewMessageRequest | null = first.request === null ? null : requestOf(first.request, first.text);
  let letter: Letter = request ? unknown : { kind: "writing" };

  const show = (next: Letter) => {
    letter = next;
    onLetter(next);
  };

  const saving = createSaving((step) => {
    if (letter.kind !== "sending") return;
    if (step === "saving") show({ kind: "sending", isLong: true });
    if (step === "lost") show(unknown);
  }, after);

  const keep = (text: string, kept: string | null) => draft.keep({ text, request: kept, ...(quote && { quote }), ...(images.length && { images }) });
  const keepAsNew = (text: string) => keep(text, null);
  // An answer that comes late empties the field only while it has the message that was sent.
  const change = (text: string) => {
    if (letter.kind !== "sending" && letter.kind !== "unknown") request = null;
    keepAsNew(text);
  };

  return {
    first: letter,
    write: change,
    quoted: () => quote,
    reply: (text: string, next: Quoted | null): void => {
      if (letter.kind === "sending" || letter.kind === "unknown") return;
      quote = next;
      change(text);
    },
    attach: (text: string, next: readonly DraftImage[]): void => {
      images = next;
      if (letter.kind === "sending" || letter.kind === "unknown") return keep(text, request?.request ?? null);
      change(text);
    },
    send: async (text: string): Promise<void> => {
      if (letter.kind === "sending" || (!text.trim() && !images.length)) return;
      const isInDoubt = letter.kind === "unknown";
      const sent = isInDoubt && request ? request : requestOf(newId(), text);
      request = sent;
      show({ kind: "sending", isLong: isInDoubt });
      keep(sent.text, sent.request);
      const attempt = saving.begin(isInDoubt);
      const answer = await answerTo(ask, sent, isInDoubt);
      if (request?.request !== sent.request || (answer.kind !== "saved" && !saving.isNewest(attempt))) return;
      saving.end();
      if (answer.kind === "saved") {
        request = null;
        draft.drop();
        quote = null;
        images = [];
      }
      if (answer.kind === "refused") keepAsNew(sent.text);
      // Who chose to edit it as a new message goes on writing when only the doubt is confirmed.
      if (answer.kind === "saved" || letter.kind !== "writing") show(answer);
    },
    writeAnother: (): void => {
      if (letter.kind !== "unknown") return;
      if (request) keepAsNew(request.text);
      show({ kind: "writing" });
    },
  };
}

const texts: Readonly<Record<Exclude<Letter["kind"], "refused" | "unknown" | "sending">, string>> = {
  writing: "",
  saved: "Saved. The app sends it when the bot can receive it.",
};

export function letterText(letter: Letter): string {
  if (letter.kind === "refused") return `${letter.reason} Nothing was saved.`;
  if (letter.kind === "sending") return letter.isLong ? "Saving…" : "";
  if (letter.kind !== "unknown") return texts[letter.kind];
  if (letter.reason === null) return lostText;
  return `${letter.reason} The page still doesn't know if the message was saved. Look at the messages of the bot before you write it again.`;
}
