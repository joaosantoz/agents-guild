import type { CardLineView, WaitedCardView } from "../../contract/board.ts";
import { type Names, placeNames } from "./text.ts";

type Listed = Pick<CardLineView, "number" | "title" | "place">;
export type Wanted = { readonly kind: "card"; readonly number: number } | { readonly kind: "several" } | { readonly kind: "refused"; readonly problem: string };

const notFound = "No card of this project has this key or title.";
const itself = "A card can't wait for itself.";
const already = (key: string): string => `This card already waits for ${key}.`;

// Undefined when the server's own words are the right ones.
export function waitRefusal(code: string, key: string): string | undefined {
  const texts: Readonly<Record<string, string>> = {
    wait_circle: `${key} already waits for this card, directly or through others. Neither would start.`,
    wait_itself: itself,
    wait_already_there: already(key),
    wait_card_not_found: notFound,
    wait_too_many: "A card can wait for at most 20 others.",
  };
  return Object.hasOwn(texts, code) ? texts[code] : undefined;
}

function numberIn(text: string, prefix: string): number | null {
  const start = `${prefix}-`.toLowerCase();
  const digits = text.startsWith(start) ? text.slice(start.length) : text;
  return /^[1-9]\d{0,14}$/.test(digits) ? Number(digits) : null;
}

// Two cards can have the same title, and then the user chooses in the list.
export function wantedCard(written: string, lines: readonly Listed[], { prefix, number, waitsFor }: { readonly prefix: string; readonly number: number; readonly waitsFor: readonly Pick<WaitedCardView, "number">[] }): Wanted {
  const text = written.trim().toLowerCase();
  const titled = lines.filter(({ title }) => title.trim().toLowerCase() === text);
  if (titled.length > 1) return { kind: "several" };
  const found = titled[0]?.number ?? numberIn(text, prefix);
  if (found === null) return { kind: "refused", problem: notFound };
  if (found === number) return { kind: "refused", problem: itself };
  if (waitsFor.some((card) => card.number === found)) return { kind: "refused", problem: already(`${prefix}-${found}`) };
  return { kind: "card", number: found };
}

// A text that names a card, such as WEB-1, stands for it also while the list suggests WEB-10.
export const namesCard = (wanted: Wanted): boolean => wanted.kind === "card" || (wanted.kind === "refused" && wanted.problem !== notFound);

const lineOf = ({ number, state }: Pick<WaitedCardView, "number" | "state">): string => `${number} ${state}`;

// Another line or another button may be under the pointer now. A card that enters at the end moves nothing.
export const hasMoved = (before: readonly Pick<WaitedCardView, "number" | "state">[], after: readonly Pick<WaitedCardView, "number" | "state">[]): boolean =>
  before.some((card, index) => !after[index] || lineOf(after[index]) !== lineOf(card));

export function waitedStateText(card: WaitedCardView, botName: Names): string {
  if (card.state === "toConfirm") return `${botName(card.doneBy).replace(/^a /, "A ")} moved it to Done`;
  if (card.state === "missing") return card.place === "done" ? "In Done, but started again" : placeNames[card.place];
  return card.state === "done" ? placeNames.done : "Removed";
}

const mostNamed = 3;

export function listedKeys(numbers: readonly number[], prefix: string): string {
  const keys = numbers.map((number) => `${prefix}-${number}`);
  const shown = keys.length > mostNamed ? [...keys.slice(0, mostNamed), `${keys.length - mostNamed} more`] : keys;
  return shown.length < 2 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
}

// What starts at once after the next click, as the server says it.
export function nextStartTexts(waitsFor: readonly WaitedCardView[], number: number, prefix: string): readonly string[] {
  return waitsFor.flatMap((card) => {
    const key = `${prefix}-${card.number}`;
    const others = card.state === "toConfirm" ? card.startsIfConfirmed.filter((other) => other !== number) : [];
    const start = others.length === 1 ? "starts" : "start";
    const clicks = { missing: `remove ${key}`, toConfirm: `confirm or remove ${key}`, removed: `take ${key} out of this list`, done: null }[card.state];
    const own = card.startsIfRemoved && clicks ? `This card starts at once if you ${clicks}.` : "";
    if (!others.length) return own ? [own] : [];
    const names = listedKeys(others, prefix);
    return [own ? `${own} If you confirm it, ${names} also ${start}.` : `${names} ${start} at once if you confirm ${key}.`];
  });
}

export const waitedByText = (started: number): string | null => (started ? `${started === 1 ? "1 card waits" : `${started} cards wait`} for it, and will need you.` : null);
