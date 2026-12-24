import type { BoardListAnswer, CardLineView, CardPlace } from "../../contract/board.ts";
import type { RoomView } from "../../contract/rooms.ts";
import type { BoardRequests } from "../board/requests.ts";
import { placeNames } from "../board/text.ts";

export type Suggestion = { readonly id: string; readonly name: string; readonly details: string; readonly written: string };
export type Suggestions = { readonly items: readonly Suggestion[]; readonly selected: number; readonly problem: string };
export type Replacement = { readonly start: number; readonly end: number; readonly text: string };
export type SuggestedProject = { readonly id: number; readonly cardPrefix: string; readonly rooms: readonly Pick<RoomView, "id" | "name">[] };

type Token = { readonly start: number; readonly end: number; readonly query: string };

const mostShown = 8;
const mostRooms = 3;
const longestQuery = 100;
const nothing: Suggestions = { items: [], selected: 0, problem: "" };

export function tokenAt(text: string, caret: number): Token | null {
  const before = text.slice(Math.max(0, caret - longestQuery - 2), caret);
  const query = /(?:^|[\s(])#((?!\s)[^#\n]*)$/.exec(before)?.[1];
  if (query === undefined || query.length > longestQuery) return null;
  return { start: caret - query.length - 1, end: caret, query };
}

function rankOf({ number, title, place }: { readonly number: number; readonly title: string; readonly place: CardPlace }, wanted: string, prefix: string): number {
  const isDone = place === "done" ? 1 : 0;
  const digits = wanted.startsWith(prefix) ? wanted.slice(prefix.length) : wanted;
  if (`${number}` === digits) return 0;
  if (digits && `${number}`.startsWith(digits)) return 2 + isDone;
  return (title.toLowerCase().startsWith(wanted) ? 4 : 6) + isDone;
}

export function suggested(query: string, cards: readonly CardLineView[], { cardPrefix, rooms }: Omit<SuggestedProject, "id">): readonly Suggestion[] {
  const wanted = query.toLowerCase();
  const prefix = `${cardPrefix}-`.toLowerCase();
  const foundRooms = rooms
    .filter(({ name }) => name.toLowerCase().includes(wanted))
    .slice(0, mostRooms)
    .map(({ id, name }) => ({ id: `room ${id}`, name: `#${name}`, details: "Room", written: `#${name}` }));
  const foundCards = cards
    .filter(({ number, title }) => `${cardPrefix}-${number} ${title}`.toLowerCase().includes(wanted))
    .toSorted((one, other) => rankOf(one, wanted, prefix) - rankOf(other, wanted, prefix))
    .slice(0, mostShown - foundRooms.length)
    .map(({ number, title, place }) => ({ id: `card ${number}`, name: `${cardPrefix}-${number} · ${title}`, details: placeNames[place], written: `${cardPrefix}-${number}` }));
  return [...foundCards, ...foundRooms];
}

export function createSuggestions(read: () => ReturnType<BoardRequests["list"]>, project: () => SuggestedProject, box: <Value>(value: Value) => { value: Value }) {
  const shown = box<Suggestions>(nothing);
  let cards: BoardListAnswer["lines"] | null = null;
  let problem = "";
  let token: Token | null = null;
  let closedAt: number | null = null;
  let isReading = false;

  const show = (): void => {
    if (token && cards) shown.value = { items: suggested(token.query, cards, project()), selected: 0, problem };
  };

  // Cards that arrive while a list is open wait for the next key, so Enter never takes a line that just changed.
  async function readCards(): Promise<void> {
    if (isReading) return;
    isReading = true;
    const sent = await read();
    isReading = false;
    problem = sent.kind === "done" ? "" : "The cards can't be read now.";
    cards = sent.kind === "done" ? sent.answer.lines : (cards ?? []);
    if (!shown.value.items.length) show();
  }

  const hide = (): void => {
    token = null;
    shown.value = nothing;
  };

  return {
    shown,
    look: (text: string, caret: number): void => {
      const next = tokenAt(text, caret);
      if (next?.start !== closedAt) closedAt = null;
      if (!next || closedAt !== null) return hide();
      const isNew = token?.start !== next.start;
      token = next;
      show();
      if (isNew) void readCards();
    },
    hide,
    close: (): void => {
      closedAt = token?.start ?? closedAt;
      hide();
    },
    move: (step: 1 | -1): void => {
      const { items, selected } = shown.value;
      shown.value = { ...shown.value, selected: (selected + step + items.length) % items.length };
    },
    take: (index: number): Replacement | null => {
      const chosen = shown.value.items[index];
      if (!token || !chosen) return null;
      const { start, end } = token;
      closedAt = start;
      hide();
      return { start, end, text: chosen.written };
    },
  };
}
