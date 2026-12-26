import type { Answer, News, Written } from "../ports/background.ts";
import type { QueueStore } from "../ports/deliveries.ts";
import { imagesInWords } from "../ports/images.ts";
import { inOneLine } from "../ports/one-line.ts";
import type { Said, SaidMessage, SaidStore } from "../ports/said.ts";
import { receivedIn } from "./received.ts";

export type SaidView = { readonly lastMessage: SaidMessage | null; readonly unseenAnswer: Answer | null };

export type SaidByBots = {
  readonly viewOf: (bot: number) => SaidView;
  readonly heard: (bot: number, news: News & { readonly conversation: string }) => boolean;
  // The conversation can't be followed anymore, so what the bot said before may be old.
  readonly lost: (bot: number) => boolean;
  readonly save: (bot: number) => void;
  readonly see: (bot: number, answerAtMilliseconds: number) => void;
};

export type SaidOptions = { readonly store: SaidStore; readonly sentWith: QueueStore["sentWith"]; readonly imagesOf: QueueStore["imagesOf"] };

const nothing: Said = { message: null, answer: null, seenAtMilliseconds: 0 };

function authorOf(sent: ReturnType<typeof receivedIn>[number]["sent"]): SaidMessage["author"] | null {
  if (!sent) return { kind: "user" };
  if (sent.kind === "goOn" || sent.room || sent.author.kind === "app") return null;
  return sent.author.kind === "bot" ? { kind: "bot", bot: sent.author.bot, name: sent.author.name } : { kind: "user" };
}

export function createSaid({ store, sentWith, imagesOf }: SaidOptions): SaidByBots {
  const known = new Map(store.all());
  const unsaved = new Set<number>();

  function wordsOf(message: number | null | undefined): string {
    return imagesInWords(message ? (imagesOf([message]).get(message)?.length ?? 0) : 0);
  }

  function messagesIn(bot: number, { kind, atMilliseconds, text }: Written): readonly SaidMessage[] {
    const parts = kind === "reply" ? [{ author: { kind: "self" } as const, text, message: null }] : receivedIn(text, (marks) => sentWith(bot, marks)).map((part) => ({ author: authorOf(part.sent), text: part.text, message: part.sent?.message }));
    return parts.flatMap(({ author, text: whole, message }) => {
      const line = author && (inOneLine(whole) || wordsOf(message));
      return author && line ? [{ author, atMilliseconds, text: line }] : [];
    });
  }

  function save(bot: number): void {
    const said = known.get(bot);
    if (!said || !unsaved.has(bot)) return;
    store.save(bot, said);
    unsaved.delete(bot);
  }

  // An answer is saved at once. A message in the middle of a turn waits for the next save of the position.
  function keep(bot: number, before: Said, next: Said): boolean {
    if (JSON.stringify(next) === JSON.stringify(before)) return false;
    known.set(bot, next);
    unsaved.add(bot);
    if (next.answer?.entry !== before.answer?.entry || !next.message) save(bot);
    return true;
  }

  return {
    viewOf: (bot) => {
      const { message, answer, seenAtMilliseconds } = known.get(bot) ?? nothing;
      const isUnseen = answer !== null && answer.atMilliseconds > seenAtMilliseconds;
      return { lastMessage: message, unseenAnswer: isUnseen ? { entry: answer.entry, atMilliseconds: answer.atMilliseconds } : null };
    },

    heard: (bot, { written, answer, conversation }) => {
      const before = known.get(bot) ?? nothing;
      const message = written.flatMap((one) => messagesIn(bot, one)).at(-1) ?? before.message;
      const answerBefore = before.answer?.conversation === conversation ? before.answer : null;
      return keep(bot, before, { ...before, message, answer: answer ? { ...answer, conversation } : answerBefore });
    },

    lost: (bot) => {
      const before = known.get(bot) ?? nothing;
      return keep(bot, before, { ...before, message: null, answer: null });
    },

    save,

    // The page can only have seen an answer that exists, so a wrong time never hides the next one.
    see: (bot, answerAtMilliseconds) => {
      const said = known.get(bot);
      const seenAtMilliseconds = Math.min(answerAtMilliseconds, said?.answer?.atMilliseconds ?? 0);
      if (!said || seenAtMilliseconds <= said.seenAtMilliseconds) return;
      store.see(bot, seenAtMilliseconds);
      known.set(bot, { ...said, seenAtMilliseconds });
    },
  };
}
