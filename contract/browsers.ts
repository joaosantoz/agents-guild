export type BrowserView = {
  readonly id: number;
  // What the browser says about itself.
  readonly name: string;
  readonly addedAtMilliseconds: number;
  readonly lastUsedAtMilliseconds: number;
  readonly removedAtMilliseconds: number | null;
  readonly isThis: boolean;
  // Whether the user already recognized it in the browser that asks. In a page that came by the address, until the server restarts.
  readonly isSeen: boolean;
};

// The removed ones are in the list too. `askedBy` is how this page entered.
export type BrowsersView = { readonly askedBy: "address" | "browser"; readonly browsers: readonly BrowserView[] };

// `publicKey` has the 65 bytes of a P-256 key, in base64url.
export type AddBrowserRequest = { readonly publicKey: string; readonly name: string };

// `token` is null when this key was already there, as after a lost answer. Then the browser enters with its key.
export type AddBrowserAnswer = { readonly browser: number; readonly token: string | null };

// The last browser that the page showed, so one that was added meanwhile stays new.
export type SeenBrowsersRequest = { readonly upTo: number };

// The new token of the address, only for a page that came by the address. Null when this page goes on with its own, or was removed.
export type RemoveBrowserAnswer = { readonly token: string | null };

export type EntryNumberAnswer = { readonly server: string; readonly number: string };

// `signature` has 64 bytes in base64url, over `signedText`, with SHA-256.
export type EnterRequest = { readonly browser: number; readonly number: string; readonly signature: string };

export type EnterAnswer = { readonly token: string };

// A list in JSON, so no part can pass for another.
export const signedText = (server: string, origin: string, number: string): string => JSON.stringify(["agents-guild: enter with the key of a browser", server, origin, number]);
