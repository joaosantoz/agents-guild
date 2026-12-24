import { isSameToken } from "./token.ts";

export const applicationProtocol = "agents-guild";
const tokenProtocol = "token.";

export type Access = {
  readonly allowedOrigins: readonly string[];
  readonly token: string;
};

export type Refusal = "host" | "origin" | "token";

type RawHeaders = readonly string[];

export function valuesOf(headers: RawHeaders, name: string): readonly string[] {
  return headers.filter((_value, index) => index % 2 === 1 && headers[index - 1]?.toLowerCase() === name);
}

export function refusePlace(headers: RawHeaders, { allowedOrigins }: Access, needsOrigin: boolean): Refusal | null {
  const [host, ...otherHosts] = valuesOf(headers, "host");
  if (host === undefined || otherHosts.length || !allowedOrigins.some((allowed) => new URL(allowed).host === host)) return "host";
  const [origin, ...otherOrigins] = valuesOf(headers, "origin");
  if (origin === undefined) return needsOrigin ? "origin" : null;
  return otherOrigins.length || !allowedOrigins.includes(origin) ? "origin" : null;
}

function refuseToken(candidates: readonly string[], { token }: Access): Refusal | null {
  const [candidate, ...others] = candidates;
  return candidate !== undefined && !others.length && isSameToken(token, candidate) ? null : "token";
}

export function refuseRequestToken(headers: RawHeaders, access: Access): Refusal | null {
  const candidates = valuesOf(headers, "authorization").map((value) => /^Bearer (\S+)$/i.exec(value)?.[1] ?? "");
  return refuseToken(candidates, access);
}

export function refuseSocketToken(headers: RawHeaders, access: Access): Refusal | null {
  const protocols = valuesOf(headers, "sec-websocket-protocol").flatMap((value) => value.split(",")).map((value) => value.trim());
  if (!protocols.includes(applicationProtocol)) return "token";
  return refuseToken(protocols.filter((protocol) => protocol.startsWith(tokenProtocol)).map((protocol) => protocol.slice(tokenProtocol.length)), access);
}
