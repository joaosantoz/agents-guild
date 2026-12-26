import type { BrowserStore, NewBrowser, SavedBrowser } from "../ports/browsers.ts";

export const mostBrowsers = 20;
export const longestBrowserName = 80;

const hidden = /[\p{C}\p{Default_Ignorable_Code_Point}\u2028\u2029\u2800]/u;

export const isBrowserName = (name: string): boolean => name.trim() === name && name.length > 0 && name.length <= longestBrowserName && !hidden.test(name);

export type BrowserAsker = { readonly kind: "address" } | { readonly kind: "browser"; readonly browser: number };

// The entries of now, which are only in the memory of the server.
export type BrowserEntries = {
  // The same token until the entry ends.
  readonly tokenOf: (browser: number) => string;
  readonly end: (browser: number | "all") => void;
  readonly renewAddress: () => string;
};

export type ListedBrowser = Omit<SavedBrowser, "seen"> & { readonly isThis: boolean; readonly isSeen: boolean };

export type BrowsersOptions = {
  readonly store: BrowserStore;
  readonly entries: BrowserEntries;
  readonly now: () => number;
  readonly changed: () => void;
};

export function createBrowsers({ store, entries, now, changed }: BrowsersOptions) {
  // Of every page that came by the address, until the server restarts.
  let seenByAddress = 0;

  // A removed browser still has the old address, and could add itself again with it.
  const renew = (asker: BrowserAsker): { readonly token: string | null } => {
    const token = entries.renewAddress();
    changed();
    return { token: asker.kind === "address" ? token : null };
  };

  return {
    revision: (): string | null => {
      try {
        return `${store.revision()}:${seenByAddress}`;
      } catch {
        return null;
      }
    },

    list: (asker: BrowserAsker): readonly ListedBrowser[] => {
      const saved = store.list();
      const own = asker.kind === "browser" ? asker.browser : null;
      const seen = own === null ? seenByAddress : (saved.find(({ id }) => id === own)?.seen ?? 0);
      return saved.map(({ seen: _seen, ...browser }) => ({ ...browser, isThis: browser.id === own, isSeen: browser.id === own || browser.id <= seen }));
    },

    add: (asker: BrowserAsker, browser: NewBrowser) => {
      if (asker.kind !== "address") return { kind: "onlyWithAddress" } as const;
      const added = store.add(browser, mostBrowsers, now());
      if (added.kind === "tooMany") return added;
      // Who only knows the key, which isn't a secret, has to prove that it has the other part.
      if (added.kind === "alreadyThere") return { kind: "alreadyThere", browser: added.browser, token: null } as const;
      const token = entries.tokenOf(added.browser);
      changed();
      return { kind: "added", browser: added.browser, token } as const;
    },

    keyOf: store.keyOf,

    // Only after the proof of the key.
    enter: (browser: number): string => {
      store.used(browser, now());
      changed();
      return entries.tokenOf(browser);
    },

    // Only a browser that exists: otherwise a later one would come already seen.
    see: (asker: BrowserAsker, upTo: number): "seen" | "notFound" => {
      if (!store.list().some(({ id }) => id === upTo)) return "notFound";
      if (asker.kind === "browser") store.saw(asker.browser, upTo);
      if (asker.kind === "address") seenByAddress = Math.max(seenByAddress, upTo);
      changed();
      return "seen";
    },

    remove: (asker: BrowserAsker, browser: number) => {
      if (!store.list().some(({ id }) => id === browser)) return { kind: "notFound" } as const;
      const removed = store.remove(browser, now());
      // Also when the row was already removed, because another program can have written that.
      entries.end(browser);
      return { kind: "removed", token: removed.length === 0 ? null : renew(asker).token } as const;
    },

    removeAll: (asker: BrowserAsker): { readonly token: string | null } => {
      store.remove("all", now());
      entries.end("all");
      return renew(asker);
    },
  };
}

export type Browsers = ReturnType<typeof createBrowsers>;
