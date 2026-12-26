export type SavedBrowser = {
  readonly id: number;
  readonly name: string;
  readonly addedAtMilliseconds: number;
  readonly lastUsedAtMilliseconds: number;
  readonly removedAtMilliseconds: number | null;
  // Up to which browser the user recognized in this one.
  readonly seen: number;
};

export type NewBrowser = { readonly publicKey: Uint8Array; readonly origin: string; readonly name: string };

export type BrowserStore = {
  // Changes with each write in the table, also when another program made it.
  readonly revision: () => string;
  // With the removed ones, by the order of the additions.
  readonly list: () => readonly SavedBrowser[];
  readonly add: (browser: NewBrowser, most: number, nowMilliseconds: number) => { readonly kind: "added" | "alreadyThere"; readonly browser: number } | { readonly kind: "tooMany" };
  // Null for one that was removed or never existed.
  readonly keyOf: (browser: number) => Pick<NewBrowser, "publicKey" | "origin"> | null;
  readonly used: (browser: number, nowMilliseconds: number) => void;
  readonly saw: (browser: number, upTo: number) => void;
  // Gives the ones that it removed now.
  readonly remove: (browser: number | "all", nowMilliseconds: number) => readonly number[];
};
