import { createEntries, type Entries, type Entry } from "./entries.ts";

export const applicationProtocol = "agents-guild";
const tokenProtocol = "token.";

export type Access = {
  readonly allowedOrigins: readonly string[];
  readonly entries: Entries;
  // The old token stops at once, with every page that came by it.
  readonly renewAddress: () => string;
  // One entry for each remembered browser, the same in all its windows, until it ends or the server restarts.
  readonly tokenOfBrowser: (browser: number) => string;
  readonly endBrowser: (browser: number | "all") => void;
};

export type AccessOptions = {
  readonly allowedOrigins: readonly string[];
  readonly token: string;
  readonly onNewAddress: (token: string) => void;
};

export type Refusal = "host" | "origin" | "token";

type RawHeaders = readonly string[];

export function createAccess({ allowedOrigins, token, onNewAddress }: AccessOptions): Access {
  const entries = createEntries();
  let address = entries.open({ kind: "address" }, token);
  const browsers = new Map<number, ReturnType<Entries["open"]>>();
  return {
    allowedOrigins,
    entries,
    renewAddress: () => {
      entries.end(address.entry);
      address = entries.open({ kind: "address" });
      onNewAddress(address.token);
      return address.token;
    },
    tokenOfBrowser: (browser) => {
      const opened = browsers.get(browser) ?? entries.open({ kind: "browser", browser });
      browsers.set(browser, opened);
      return opened.token;
    },
    endBrowser: (browser) => {
      [...browsers].filter(([id]) => browser === "all" || id === browser).forEach(([id, { entry }]) => {
        browsers.delete(id);
        entries.end(entry);
      });
    },
  };
}

export function valuesOf(headers: RawHeaders, name: string): readonly string[] {
  return headers.filter((_value, index) => index % 2 === 1 && headers[index - 1]?.toLowerCase() === name);
}

export function refusePlace(headers: RawHeaders, { allowedOrigins }: Pick<Access, "allowedOrigins">, needsOrigin: boolean): Refusal | null {
  const [host, ...otherHosts] = valuesOf(headers, "host");
  if (host === undefined || otherHosts.length || !allowedOrigins.some((allowed) => new URL(allowed).host === host)) return "host";
  const [origin, ...otherOrigins] = valuesOf(headers, "origin");
  if (origin === undefined) return needsOrigin ? "origin" : null;
  return otherOrigins.length || !allowedOrigins.includes(origin) ? "origin" : null;
}

function entryOf(candidates: readonly string[], { entries }: Access): Entry | null {
  const [candidate, ...others] = candidates;
  return candidate !== undefined && !others.length ? entries.entryOf(candidate) : null;
}

export function entryOfRequest(headers: RawHeaders, access: Access): Entry | null {
  const candidates = valuesOf(headers, "authorization").map((value) => /^Bearer (\S+)$/i.exec(value)?.[1] ?? "");
  return entryOf(candidates, access);
}

export function entryOfSocket(headers: RawHeaders, access: Access): Entry | null {
  const protocols = valuesOf(headers, "sec-websocket-protocol").flatMap((value) => value.split(",")).map((value) => value.trim());
  if (!protocols.includes(applicationProtocol)) return null;
  return entryOf(protocols.filter((protocol) => protocol.startsWith(tokenProtocol)).map((protocol) => protocol.slice(tokenProtocol.length)), access);
}
