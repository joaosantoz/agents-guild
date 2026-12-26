import type { Choice } from "./questions/choices.ts";
import { cardPriorities, cardTypes } from "../contract/board.ts";
import type { Draft, Fields } from "./board/draft.ts";
import type { LiveOwners } from "./drafts.ts";

export type KeptTexts = ReturnType<typeof createKeptTexts>;
type Options = {
  readonly storage: () => Storage;
  readonly now: () => number;
  // Another one in each page that is open.
  readonly tab: string;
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

const parsed = (raw: string | null): { readonly keptAtMilliseconds?: unknown; readonly tab?: unknown; readonly content?: unknown } => attempt(() => JSON.parse(raw ?? "null"), null) ?? {};

// When the user wrote it last, in any of its fields.
function lastWritten(content: unknown): number {
  const { writtenAt } = (content ?? {}) as { readonly writtenAt?: number | Record<string, number> };
  return typeof writtenAt === "object" ? Math.max(0, ...Object.values(writtenAt)) : (writtenAt ?? 0);
}

const teamPrefix = (team: string) => `${prefix}${team}.`;

// The same text in two tabs is one text, whenever each one was written.
const bodyOf = (content: unknown): string => JSON.stringify(content, (name, value: unknown) => (name === "writtenAt" ? undefined : value));
const otherSlot = /^other\.[^.]+\./;
const botAsked = (name: string): number | null => Number(/^question\.(\d+)\./.exec(name)?.[1] ?? 0) || null;

// What another tab keeps of the same place. "slot" and "raw" say which one it is and that it is still the same.
export type OtherText = { readonly slot: string; readonly raw: string; readonly content: unknown };

// The texts that were written and not saved yet, in this browser. The message box keeps its own, in drafts.ts.
// Each place has one slot. A tab that finds there a text that it didn't read or write keeps its own in another slot, "other.TAB.NAME".
export function createKeptTexts({ storage, now, after, tab }: Options) {
  // What this page read or wrote in each place, so it never removes or changes the text of another tab.
  const mine = new Map<string, { readonly team: string; readonly name: string; readonly slot: string; readonly raw: string | null; readonly content: string }>();
  const waiting = new Map<string, { readonly team: string; readonly name: string; readonly content: unknown }>();
  let cancel: (() => void) | null = null;
  let slots = 0;

  const rawOf = (key: string): string | null => attempt(() => storage().getItem(key), null);
  const removeItem = (key: string): void => attempt(() => storage().removeItem(key), undefined);
  const setItem = (key: string, content: unknown, writer: unknown = tab): string | null => {
    const raw = JSON.stringify({ keptAtMilliseconds: now(), tab: writer, content });
    return attempt(() => {
      storage().setItem(key, raw);
      return raw;
    }, null);
  };
  const newSlot = (name: string): string => `other.${tab}-${(slots += 1)}.${name}`;
  const namesOf = (team: string): readonly string[] => {
    const start = teamPrefix(team);
    return attempt(() => Object.keys(storage()).filter((key) => key.startsWith(start)).map((key) => key.slice(start.length)), []);
  };

  // Every text of this place, the newest first.
  function allOf(team: string, name: string): readonly OtherText[] {
    return namesOf(team)
      .filter((slot) => slot.replace(otherSlot, "") === name)
      .flatMap((slot) => {
        const raw = rawOf(teamPrefix(team) + slot);
        const content = parsed(raw).content ?? null;
        return raw === null || content === null ? [] : [{ slot, raw, content }];
      })
      .toSorted((one, other) => lastWritten(other.content) - lastWritten(one.content));
  }

  function put(team: string, name: string, content: unknown): void {
    const place = teamPrefix(team) + name;
    const next = JSON.stringify(content);
    const before = mine.get(place);
    if (next === (before?.content ?? "null")) return;
    const slot = before?.slot ?? name;
    const present = rawOf(teamPrefix(team) + slot);
    if (content === null) {
      if (before?.raw && present === before.raw) removeItem(teamPrefix(team) + slot);
      return void mine.delete(place);
    }
    const isOfAnother = present !== null && present !== before?.raw;
    const own = isOfAnother ? newSlot(name) : slot;
    const raw = setItem(teamPrefix(team) + own, content);
    mine.set(place, { team, name, slot: own, raw: raw ?? (isOfAnother ? null : (before?.raw ?? null)), content: next });
  }

  function flush(): void {
    cancel?.();
    cancel = null;
    const all = [...waiting.values()];
    waiting.clear();
    all.forEach(({ team, name, content }) => put(team, name, content));
  }

  return {
    flush,
    // The text of this page, or the newest one. An older copy of it leaves, or it would come back after this one is saved.
    read: (team: string, name: string): unknown => {
      const place = teamPrefix(team) + name;
      const all = allOf(team, name);
      const own = mine.get(place);
      const found = all.find(({ slot, raw }) => slot === own?.slot && raw === own.raw) ?? all[0];
      if (!found) return null;
      const bodies = new Set([bodyOf(found.content)]);
      const isCopy = (content: unknown): boolean => bodies.size === bodies.add(bodyOf(content)).size;
      all.filter((one) => one !== found && isCopy(one.content)).forEach(({ slot }) => removeItem(teamPrefix(team) + slot));
      mine.set(place, { team, name, slot: found.slot, raw: found.raw, content: JSON.stringify(found.content) });
      return found.content;
    },
    // What the other tabs keep of this place, the newest first.
    others: (team: string, name: string): readonly OtherText[] => {
      const own = mine.get(teamPrefix(team) + name);
      return allOf(team, name).filter(({ slot, raw }) => slot !== own?.slot || raw !== own.raw);
    },
    // Another tab wrote in the slot of a text that this page still has. When it took the text of this page and changed it, this page keeps its own in another slot.
    // A tab that goes on with its own text replaces nothing, and what was saved or discarded there doesn't come back.
    follow: (key: string | null, raw: string | null): void => {
      const own = [...mine.entries()].find(([, { team, slot }]) => teamPrefix(team) + slot === key);
      if (!own || raw === null || own[1].raw === null || raw === own[1].raw) return;
      const [place, { team, name, raw: before }] = own;
      if (waiting.has(place)) return flush();
      const [next, last] = [parsed(raw), parsed(before)];
      if (next.tab === last.tab || bodyOf(next.content) === bodyOf(last.content)) return;
      const slot = newSlot(name);
      mine.set(place, { team, name, slot, raw: setItem(teamPrefix(team) + slot, last.content), content: JSON.stringify(last.content) });
    },
    // Only the text that the user saw: if its tab changed it since, it stays.
    changeOther: (team: string, { slot, raw }: OtherText, content: unknown): void => {
      const key = teamPrefix(team) + slot;
      if (rawOf(key) !== raw) return;
      if (content === null) return removeItem(key);
      setItem(key, content, parsed(raw).tab);
    },
    // Never at each key: after a short pause, or when the page is hidden. What was sent or discarded leaves at once.
    keep: (team: string, name: string, content: unknown): void => {
      const place = teamPrefix(team) + name;
      if (content === null) {
        waiting.delete(place);
        return put(team, name, null);
      }
      waiting.set(place, { team, name, content });
      cancel ??= after(pause, flush);
    },
    // The names of what is kept with this beginning, in any tab.
    names: (team: string, beginning: string): readonly string[] => [...new Set(namesOf(team).map((slot) => slot.replace(otherSlot, "")))].filter((name) => name.startsWith(beginning)),
    // The texts of this team never leave alone, except the answers to a removed bot, which no place shows. The ones of another team leave after a month.
    dropOld: (live: Pick<LiveOwners, "team" | "bots"> | null): void => {
      const isOfRemoved = (name: string): boolean => {
        const bot = botAsked(name);
        return bot !== null && live !== null && !live.bots.includes(bot);
      };
      [...waiting].filter(([, { team, name }]) => team === live?.team && isOfRemoved(name)).forEach(([place]) => waiting.delete(place));
      if (live) namesOf(live.team).filter((slot) => isOfRemoved(slot.replace(otherSlot, ""))).forEach((slot) => removeItem(teamPrefix(live.team) + slot));
      attempt(() => {
        const kept = storage();
        Object.keys(kept)
          .filter((key) => key.startsWith(prefix) && (live === null || !key.startsWith(teamPrefix(live.team))))
          .filter((key) => now() - Number(parsed(kept.getItem(key)).keptAtMilliseconds ?? 0) > othersKeptForMilliseconds)
          .forEach((key) => kept.removeItem(key));
      }, undefined);
    },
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
