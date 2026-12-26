import type { BrowsersView, BrowserView } from "../../contract/browsers.ts";
import type { Need } from "../inbox/needs.ts";
import { atText, hourText, stampText } from "../list/time.ts";

export const isActive = ({ removedAtMilliseconds }: BrowserView): boolean => removedAtMilliseconds === null;

const removedAt = ({ removedAtMilliseconds }: BrowserView): number => removedAtMilliseconds ?? 0;

export const activeIn = ({ browsers }: BrowsersView): readonly BrowserView[] => browsers.filter(isActive).toSorted((one, other) => other.lastUsedAtMilliseconds - one.lastUsedAtMilliseconds || other.id - one.id);
export const removedIn = ({ browsers }: BrowsersView): readonly BrowserView[] => browsers.filter((browser) => !isActive(browser)).toSorted((one, other) => removedAt(other) - removedAt(one) || other.id - one.id);

export const usedText = ({ addedAtMilliseconds, lastUsedAtMilliseconds }: BrowserView, now: number): string => `Since ${stampText(addedAtMilliseconds, now)} · Last used ${atText(lastUsedAtMilliseconds, now)}`;
export const removedText = (browser: BrowserView, now: number): string => `Added ${stampText(browser.addedAtMilliseconds, now)} · Removed ${atText(removedAt(browser), now)}`;

export const nameText = "The name is what each browser says about itself.";
export const beforeText = "Remove also changes the address. Pages opened with the old one stop, and the new one is in the terminal of the server.";
export const changedText = "The address changed. The new one is in the terminal of the server.";
export const emptyText = "No browser is remembered. Each one asks for the address.";

export const askBefore = ({ askedBy }: BrowsersView): string =>
  askedBy === "browser" ? "This page stops too. To open it again, paste the new address, which is in the terminal of the server." : "Every remembered browser stops.";

export type NewRow = { readonly id: number; readonly name: string; readonly text: string; readonly canRemove: boolean };
export type NewBrowsers = {
  readonly title: string;
  readonly rows: readonly NewRow[];
  readonly answer: string;
  // The last one that the page shows, so the answer doesn't count for one that comes later.
  readonly upTo: number;
  readonly note: string | null;
  readonly sinceMilliseconds: number;
};

export const newBrowsersKey = "browsers";

const sameDay = (one: number, other: number): boolean => new Date(one).toDateString() === new Date(other).toDateString();

function rowText(browser: BrowserView, isAlone: boolean, isRemovedHere: boolean, now: number): string {
  const { addedAtMilliseconds: added } = browser;
  if (isRemovedHere) return "Removed. The address changed, and the new one is in the terminal of the server.";
  if (isActive(browser)) return `${browser.name}, ${atText(added, now)}.${isAlone ? " If it wasn't you, remove it." : ""}`;
  const removed = removedAt(browser);
  return `${browser.name}. Added ${atText(added, now)}, removed ${sameDay(added, removed) ? `at ${hourText(removed)}` : atText(removed, now)}.`;
}

function titleOf(active: number, all: number): string {
  if (active > 1) return `${active} browsers can open the app. Are they all yours?`;
  if (active === 1) return "A new browser can open the app";
  return all === 1 ? "A browser could open the app, and was removed" : `${all} browsers could open the app, and were removed`;
}

function answerOf(active: number): string {
  if (active === 0) return "Got it";
  return active === 1 ? "It was me" : "They are mine";
}

// One line for all of them, because the server keeps only up to which one the user answered.
export function newBrowsersOf(view: BrowsersView | null, removedHere: ReadonlySet<number>, now: number): NewBrowsers | null {
  const unseen = (view?.browsers ?? []).filter(({ isSeen, isThis }) => !isSeen && !isThis).toSorted((one, other) => other.id - one.id);
  const [last] = unseen;
  if (!view || !last) return null;
  const active = unseen.filter(isActive).length;
  return {
    title: titleOf(active, unseen.length),
    rows: unseen.map((browser) => ({ id: browser.id, name: browser.name, text: rowText(browser, unseen.length === 1, removedHere.has(browser.id) && !isActive(browser), now), canRemove: isActive(browser) })),
    answer: answerOf(active),
    upTo: last.id,
    note: view.askedBy === "address" ? "This browser isn't remembered, so the question comes back when the server restarts." : null,
    sinceMilliseconds: last.addedAtMilliseconds,
  };
}

// No bot is in this line, so it has no picture, and it opens the Inbox.
export const browsersNeed = ({ title, rows, sinceMilliseconds }: NewBrowsers): Need => ({
  key: newBrowsersKey,
  bot: 0,
  bots: [],
  sinceMilliseconds,
  shown: { key: newBrowsersKey, bot: title, state: "", tone: "needsYou", details: "", text: rows.map(({ text }) => text).join(" "), notes: [], items: [], actions: [], place: null, placeText: "" },
});
