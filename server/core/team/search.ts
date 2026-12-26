import { type FoundCard, type FoundText, type SavedMessage, type SearchAuthor, SearchError, type SearchPlace, type SearchProblem, type SearchProject, type SearchStore } from "../ports/search.ts";
import { startOf } from "./text.ts";

export const longestSearch = 200;
export const mostResults = 20;
export const partMilliseconds = 10;
export const pauseMilliseconds = 10;
export const searchMilliseconds = 50;
export const lookEveryMilliseconds = 60_000;
export const retryAfterMilliseconds = 60_000;

const longestText = 64 * 1024;
const pieceBefore = 60;
const pieceLength = 200;
const spareForLetter = 40;

export type Piece = { readonly text: string; readonly matches: readonly (readonly [start: number, end: number])[]; readonly isCutBefore: boolean; readonly isCutAfter: boolean };

export type SearchResult = {
  readonly kind: "bot" | "room" | FoundText["kind"];
  readonly id: number;
  readonly place: SearchPlace;
  readonly author: SearchAuthor | null;
  readonly atMilliseconds: number;
  readonly project?: SearchProject;
  readonly piece: Piece;
};

export type Searched =
  | { readonly kind: "found"; readonly results: readonly SearchResult[]; readonly hasMore: boolean; readonly isComplete: boolean }
  | { readonly kind: "unavailable"; readonly problem: SearchProblem }
  | { readonly kind: "projectNotFound" };

const letters = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const tokens = /[\p{L}\p{N}\p{Co}][\p{L}\p{N}\p{M}\p{Co}]*/gu;

const folded = (text: string): string => text.normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase();

const tokensIn = (text: string): readonly string[] => [...text.matchAll(tokens)].map(([token]) => folded(token));

export const wordsOf = (given: string): readonly string[] =>
  [...given.toWellFormed()].slice(0, longestSearch).join("").split(/[\s\p{Cc}]+/u).filter((word) => tokensIn(word).length > 0);

function matcherOf(words: readonly string[]): (token: string) => boolean {
  const wanted = words.flatMap(tokensIn);
  const beginning = wanted.at(-1);
  const whole = new Set(wanted);
  return (token) => whole.has(token) || (beginning !== undefined && token.startsWith(beginning));
}

function placeOfFirst(text: string, isWanted: (token: string) => boolean): number | null {
  for (const { 0: token, index } of text.matchAll(tokens)) if (isWanted(folded(token))) return index;
  return null;
}

function wholeLetters(text: string, from: number, to: number): readonly [start: number, end: number] {
  const first = Math.max(0, from - spareForLetter);
  const edges = [...letters.segment(text.slice(first, to + spareForLetter))].map(({ index }) => first + index);
  const start = from === 0 ? 0 : edges.find((edge) => edge >= from) ?? from;
  const end = to >= text.length ? text.length : edges.findLast((edge) => edge <= to) ?? to;
  return [start, end];
}

export function pieceOf(texts: readonly string[], words: readonly string[]): Piece {
  const isWanted = matcherOf(words);
  const found = texts.map((text) => ({ text, place: placeOfFirst(text, isWanted) })).find(({ place }) => place !== null);
  const { text, place } = { text: found?.text ?? texts[0] ?? "", place: found?.place ?? 0 };
  const from = Math.max(0, place - pieceBefore);
  const [start, end] = wholeLetters(text, from, from + pieceLength);
  const piece = text.slice(start, end);
  const matches = [...piece.matchAll(tokens)].filter(([token]) => isWanted(folded(token))).map(({ 0: token, index }) => [index, index + token.length] as const);
  return { text: piece.replaceAll(/\s/g, " "), matches, isCutBefore: start > 0, isCutAfter: end < text.length };
}

const wholeKey = /^\s*(\S+)-([1-9]\d{0,14})\s*$/u;

// The line of the result already has the title, so the piece begins with the details.
function resultOf({ texts: [title = "", details = ""], project, ...card }: FoundCard, searched: number): SearchResult {
  return { ...card, ...(project.id !== searched && { project }), piece: pieceOf([details || title], []) };
}

export type ShownMessage = SavedMessage & { readonly cutFrom: number | null };

export type SearchOptions = {
  readonly store: SearchStore;
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly tell: (error: SearchError) => void;
};

export type Search = ReturnType<typeof createSearch>;

export function createSearch({ store, now, after, tell }: SearchOptions) {
  let failure: { readonly problem: SearchProblem; readonly atMilliseconds: number } | null = null;
  let remadeAtMilliseconds: number | null = null;
  let cancel: (() => void) | null = null;
  let isStopped = false;

  const canRemake = () => remadeAtMilliseconds === null || now() - remadeAtMilliseconds >= retryAfterMilliseconds;

  function remaking<Value>(work: () => Value): Value {
    try {
      return work();
    } catch (error) {
      const isOld = error instanceof SearchError && (error.problem === "damaged" || error.problem === "otherTeam");
      if (!isOld || !canRemake()) throw error;
      remadeAtMilliseconds = now();
      store.remake();
      return work();
    }
  }

  function trying<Value>(work: () => Value): Value | null {
    try {
      const value = work();
      failure = null;
      return value;
    } catch (error) {
      const known = error instanceof SearchError ? error : new SearchError("other", error instanceof Error ? error.message : String(error));
      failure = { problem: known.problem, atMilliseconds: now() };
      cancel?.();
      cancel = null;
      tell(known);
      return null;
    }
  }

  function lookAfter(isComplete: boolean): void {
    cancel?.();
    cancel = isStopped ? null : after(isComplete ? lookEveryMilliseconds : pauseMilliseconds, () => look((work) => work()));
  }

  function look(run: (work: () => boolean) => boolean): void {
    const isComplete = trying(() => run(() => store.update(partMilliseconds)));
    if (isComplete !== null) lookAfter(isComplete);
  }

  return {
    start: () => {
      cancel = after(0, () => look(remaking));
    },

    find: (project: number, given: string): Searched => {
      if (!store.hasProject(project)) return { kind: "projectNotFound" };
      const words = wordsOf(given);
      if (!words.length) return { kind: "found", results: [], hasMore: false, isComplete: true };
      if (failure && now() - failure.atMilliseconds < retryAfterMilliseconds) return { kind: "unavailable", problem: failure.problem };
      const answer = trying(() => remaking(() => ({ isComplete: store.update(searchMilliseconds), texts: store.find(project, words, mostResults + 1) })));
      if (!answer) return { kind: "unavailable", problem: failure?.problem ?? "other" };
      lookAfter(answer.isComplete);
      const wanted = words.flatMap(tokensIn);
      const names = store.names(project).filter(({ name }) => wanted.every((word) => tokensIn(name).some((token) => token.startsWith(word))));
      const named = names.map(({ kind, id, name, atMilliseconds }) => ({
        kind, id, author: null, atMilliseconds, texts: [name],
        place: kind === "bot" ? ({ kind: "conversation", bot: id, name } as const) : ({ kind: "room", room: id, name } as const),
      }));
      const [, prefix, number] = wholeKey.exec(given) ?? [];
      const card = prefix === undefined ? null : store.card(prefix, Number(number));
      const others = answer.texts.filter(({ kind, id }) => kind !== "card" || id !== card?.id);
      const all = [...named, ...others.toSorted((first, second) => second.atMilliseconds - first.atMilliseconds)];
      const most = card ? mostResults - 1 : mostResults;
      const results = [...(card ? [resultOf(card, project)] : []), ...all.slice(0, most).map(({ texts, ...found }) => ({ ...found, piece: pieceOf(texts, words) }))];
      return { kind: "found", results, hasMore: all.length > most, isComplete: answer.isComplete };
    },

    message: (project: number, bot: number, message: number): ShownMessage | null => {
      const saved = store.message(project, bot, message);
      if (!saved) return null;
      const text = startOf(saved.text, longestText);
      return { ...saved, text, cutFrom: text.length < saved.text.length ? saved.text.length : null };
    },

    stop: () => {
      isStopped = true;
      cancel?.();
      cancel = null;
    },
  };
}
