import type { Choice } from "./questions/choices.ts";
import { cardPriorities, cardTypes } from "../contract/board.ts";
import type { Draft, Fields } from "./board/draft.ts";

export type KeptTexts = ReturnType<typeof createKeptTexts>;
type Options = {
  readonly storage: () => Storage;
  readonly now: () => number;
  // It returns what cancels the wait.
  readonly after: (milliseconds: number, run: () => void) => () => void;
};

const prefix = "agents-guild.text.";
const pause = 500;
const othersKeptForMilliseconds = 30 * 24 * 60 * 60 * 1000;

function attempt<Result>(work: () => Result, otherwise: Result): Result {
  try {
    return work();
  } catch {
    return otherwise;
  }
}

const parsed = (raw: string | null): { readonly keptAtMilliseconds?: unknown; readonly content?: unknown } => attempt(() => JSON.parse(raw ?? "null"), null) ?? {};

// When the user wrote it last, in any of its fields.
function lastWritten(content: unknown): number {
  const { writtenAt } = (content ?? {}) as { readonly writtenAt?: number | Record<string, number> };
  return typeof writtenAt === "object" ? Math.max(0, ...Object.values(writtenAt)) : (writtenAt ?? 0);
}

const teamPrefix = (team: string) => `${prefix}${team}.`;

// The texts that were written and not saved yet, in this browser. The message box keeps its own, in drafts.ts.
export function createKeptTexts({ storage, now, after }: Options) {
  // What this page read or wrote in each place, so it never removes the text of another tab.
  const mine = new Map<string, { readonly raw: string | null; readonly content: string }>();
  const waiting = new Map<string, unknown>();
  let cancel: (() => void) | null = null;

  const rawOf = (key: string): string | null => attempt(() => storage().getItem(key), null);

  function put(key: string, content: unknown): void {
    const next = JSON.stringify(content);
    const before = mine.get(key);
    if (next === (before?.content ?? "null")) return;
    if (content === null) {
      if (before?.raw && rawOf(key) === before.raw) attempt(() => storage().removeItem(key), undefined);
      return void mine.delete(key);
    }
    // Another tab can have a newer text of the same place.
    const present = rawOf(key);
    if (present !== null && present !== before?.raw && lastWritten(parsed(present).content) >= lastWritten(content)) return;
    const raw = JSON.stringify({ keptAtMilliseconds: now(), content });
    const isKept = attempt(() => {
      storage().setItem(key, raw);
      return true;
    }, false);
    mine.set(key, { raw: isKept ? raw : (before?.raw ?? null), content: next });
  }

  function flush(): void {
    cancel?.();
    cancel = null;
    const all = [...waiting];
    waiting.clear();
    all.forEach(([key, content]) => put(key, content));
  }

  return {
    flush,
    read: (team: string, name: string): unknown => {
      const key = teamPrefix(team) + name;
      const raw = rawOf(key);
      const content = parsed(raw).content ?? null;
      if (content !== null) mine.set(key, { raw, content: JSON.stringify(content) });
      return content;
    },
    // Never at each key: after a short pause, or when the page is hidden. What was sent or discarded leaves at once.
    keep: (team: string, name: string, content: unknown): void => {
      const key = teamPrefix(team) + name;
      if (content === null) {
        waiting.delete(key);
        return put(key, null);
      }
      waiting.set(key, content);
      cancel ??= after(pause, flush);
    },
    // The names of what is kept with this beginning.
    names: (team: string, beginning: string): readonly string[] => {
      const start = teamPrefix(team) + beginning;
      return attempt(() => Object.keys(storage()).filter((key) => key.startsWith(start)).map((key) => key.slice(teamPrefix(team).length)), []);
    },
    // The texts of this team never leave alone. The ones of another team leave after a month.
    dropOld: (team: string | null): void =>
      attempt(() => {
        const kept = storage();
        Object.keys(kept)
          .filter((key) => key.startsWith(prefix) && (team === null || !key.startsWith(teamPrefix(team))))
          .filter((key) => now() - Number(parsed(kept.getItem(key)).keptAtMilliseconds ?? 0) > othersKeptForMilliseconds)
          .forEach((key) => kept.removeItem(key));
      }, undefined),
  };
}

type Written = { readonly content: string; readonly id: string };
export type CardText = {
  readonly draft: Draft | null;
  readonly comment: string;
  readonly reason: string;
  readonly missing: string;
  readonly sentComment: Written | null;
  readonly answer: { readonly text: string; readonly question: string | null };
  readonly sentToBot: Written | null;
  readonly writtenAt: Readonly<Record<string, number>>;
};
// "sent" is the last try to create it, so another try with the same texts has the same identifier.
export type NewCardText = Fields & { readonly bot: number | null; readonly epic: number | null; readonly sent: Written | null; readonly writtenAt: number };
export type NoteText = { readonly text: string; readonly isDecision: boolean; readonly writtenAt: number };
// "wasTried": it was sent, and no answer said that it failed.
export type FormText = { readonly texts: Readonly<Record<string, string>>; readonly writtenAt: number; readonly wasTried: boolean };
export type QuestionText = { readonly at: number; readonly parts: string; readonly choices: readonly Choice[]; readonly writtenAt: number; readonly wasTried: boolean };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const areFields = (value: unknown): value is Fields => isObject(value) && ["title", "details", "doneWhen"].every((name) => typeof value[name] === "string");
const isWritten = (value: unknown): boolean => value === null || (isObject(value) && typeof value["content"] === "string" && typeof value["id"] === "string");
const isDraft = (value: unknown): boolean => value === null || (isObject(value) && [value["base"], value["values"], value["present"]].every(areFields) && typeof value["version"] === "number" && Array.isArray(value["changedUnder"]));
const isChoice = (value: unknown): boolean => isObject(value) && Array.isArray(value["options"]) && value["options"].every(Number.isInteger) && (value["text"] === null || typeof value["text"] === "string");

export const cardName = (project: number, number: number | "") => `card.${project}.${number}`;
export const newCardName = (project: number) => `new-card.${project}`;
export const newBotName = (project: number) => `new-bot.${project}`;
export const newTaskName = "new-task";
export const noteName = (project: number) => `note.${project}`;
export const questionName = (bot: number, request: string) => `question.${bot}.${request}`;

// The browser can have what an older version of the page wrote.
export function cardTextIn(value: unknown): CardText | null {
  const isCard = isObject(value) && isDraft(value["draft"]) && typeof value["comment"] === "string" && isWritten(value["sentComment"]) && isObject(value["answer"]) && typeof value["answer"]["text"] === "string" && isWritten(value["sentToBot"]) && isObject(value["writtenAt"]);
  if (!isCard) return null;
  const { reason, missing } = value;
  return { ...(value as CardText), reason: typeof reason === "string" ? reason : "", missing: typeof missing === "string" ? missing : "" };
}
export function newCardIn(value: unknown): NewCardText | null {
  const isOneOf = (known: readonly string[], name: string): boolean => isObject(value) && (value[name] === null || known.includes(String(value[name])));
  const isNew = isObject(value) && isOneOf(cardPriorities, "priority") && isOneOf(cardTypes, "cardKind") && [value["bot"], value["epic"]].every((id) => id === null || Number.isInteger(id)) && isWritten(value["sent"]) && typeof value["writtenAt"] === "number" && areFields(value);
  return isNew ? (value as NewCardText) : null;
}
export function formTextIn(value: unknown, names: readonly string[]): FormText | null {
  if (!isObject(value) || typeof value["writtenAt"] !== "number" || typeof value["wasTried"] !== "boolean") return null;
  const { texts } = value;
  return isObject(texts) && names.every((name) => typeof texts[name] === "string") ? (value as FormText) : null;
}
export const formTextOf = (texts: FormText["texts"], writtenAt: number, wasTried = false): FormText | null => (Object.values(texts).some((text) => text.trim()) ? { texts: { ...texts }, writtenAt, wasTried } : null);
export const noteTextIn = (value: unknown): NoteText | null => (isObject(value) && typeof value["text"] === "string" && typeof value["isDecision"] === "boolean" && typeof value["writtenAt"] === "number" ? (value as NoteText) : null);
export const questionTextIn = (value: unknown): QuestionText | null =>
  isObject(value) && Number.isInteger(value["at"]) && typeof value["parts"] === "string" && Array.isArray(value["choices"]) && value["choices"].every(isChoice) && typeof value["wasTried"] === "boolean" && typeof value["writtenAt"] === "number" ? (value as QuestionText) : null;
