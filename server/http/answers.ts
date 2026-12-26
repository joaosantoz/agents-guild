import type { ErrorAnswer } from "../../contract/requests.ts";
import type { Refusal } from "../security/access.ts";
import type { Answer } from "./routes.ts";

const policy = (styleElements: string) =>
  `default-src 'none'; script-src 'self'; style-src ${styleElements}; style-src-attr 'unsafe-inline'; img-src 'self' blob:; font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

export const policyWithStyleNonce = (nonce: string) => ({ "Content-Security-Policy": policy(`'self' 'nonce-${nonce}'`) });

export const securityHeaders: Readonly<Record<string, string>> = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": policy("'self'"),
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

export const failure = (status: number, code: string, message: string): Answer => ({ status, body: { error: { code, message } } satisfies ErrorAnswer });

export const refusals: Readonly<Record<Refusal, Answer>> = {
  host: failure(403, "host_refused", "This address isn't allowed."),
  origin: failure(403, "origin_refused", "This page isn't allowed to use the server."),
  token: failure(401, "token_refused", "Open the address that the server showed when it started."),
};

export const failures = {
  invalidBody: failure(400, "invalid_body", "The body must be valid JSON."),
  notFound: failure(404, "not_found", "There is nothing at this address."),
  wrongMethod: failure(405, "wrong_method", "This address doesn't accept this method."),
  bodyTooLarge: failure(413, "body_too_large", "The body is too large."),
  wrongType: failure(415, "wrong_type", "The body must be JSON."),
  wrongBytesType: failure(415, "wrong_type", "The body must be application/octet-stream."),
  unexpected: failure(500, "unexpected", "Something failed in the server."),
};
