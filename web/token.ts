const storageKey = "agents-guild.token";
const fragment = /^#token=([A-Za-z0-9_-]+)$/;

// The page never writes over this address before it is read.
export const isTokenAddress = (hash: string): boolean => hash.startsWith("#token=");

type Place = { readonly hash: string; readonly pathname: string };

export function takeToken(place: Place, storage: Pick<Storage, "getItem" | "setItem">, cleanAddress: (path: string) => void): string | null {
  const received = fragment.exec(place.hash)?.[1];
  if (received === undefined) return storage.getItem(storageKey);
  storage.setItem(storageKey, received);
  cleanAddress(place.pathname);
  return received;
}
