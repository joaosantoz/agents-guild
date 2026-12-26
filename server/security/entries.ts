import { createToken, isSameToken } from "./token.ts";

export type Asker = { readonly kind: "address" } | { readonly kind: "browser"; readonly browser: number };

// One way in, with a token of its own. Whoever asks keeps it from the start, so a new token of the same asker is another entry.
export type Entry = { readonly asker: Asker };

export type Connection = { readonly end: () => void };

export type Entries = {
  readonly open: (asker: Asker, token?: string) => { readonly entry: Entry; readonly token: string };
  readonly entryOf: (token: string) => Entry | null;
  readonly isOpen: (entry: Entry) => boolean;
  // Gives what forgets the connection.
  readonly hold: (entry: Entry, connection: Connection) => () => void;
  // Nothing waits here: when it returns, the token is refused and no connection of the entry is heard.
  readonly end: (entry: Entry) => void;
};

export function createEntries(): Entries {
  const opened = new Map<Entry, { readonly token: string; readonly connections: Set<Connection> }>();
  return {
    open: (asker, token = createToken()) => {
      const entry = { asker };
      opened.set(entry, { token, connections: new Set() });
      return { entry, token };
    },
    entryOf: (candidate) => [...opened].find(([, { token }]) => isSameToken(token, candidate))?.[0] ?? null,
    isOpen: (entry) => opened.has(entry),
    hold: (entry, connection) => {
      const connections = opened.get(entry)?.connections;
      if (!connections) {
        connection.end();
        return () => undefined;
      }
      connections.add(connection);
      return () => void connections.delete(connection);
    },
    end: (entry) => {
      const connections = opened.get(entry)?.connections ?? [];
      opened.delete(entry);
      [...connections].forEach((connection) => connection.end());
    },
  };
}
