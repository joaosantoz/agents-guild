const storageKey = "agents-guild.token";
const fragment = /^#token=([A-Za-z0-9_-]+)$/;

// The page never writes over this address before it is read.
export const isTokenAddress = (hash: string): boolean => hash.startsWith("#token=");

export const tokenIn = (hash: string): string | null => fragment.exec(hash)?.[1] ?? null;

type Place = { readonly hash: string; readonly pathname: string };

export const keepToken = (storage: Pick<Storage, "setItem">, token: string): void => storage.setItem(storageKey, token);

export function takeToken(place: Place, storage: Pick<Storage, "getItem" | "setItem">, cleanAddress: (path: string) => void): string | null {
  const received = tokenIn(place.hash);
  if (received === null) return storage.getItem(storageKey);
  keepToken(storage, received);
  cleanAddress(place.pathname);
  return received;
}
