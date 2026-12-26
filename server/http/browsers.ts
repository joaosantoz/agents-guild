import { signedText, type AddBrowserAnswer, type BrowsersView, type EnterAnswer, type EntryNumberAnswer, type RemoveBrowserAnswer } from "../../contract/browsers.ts";
import { isBrowserName, type Browsers } from "../core/team/browsers.ts";
import { publicKeyOf, type KeyProofs } from "../security/key-proofs.ts";
import { failure, failures } from "./answers.ts";
import type { Answer, AskedRequest, AskedRoute, OpenRoute } from "./routes.ts";

const browserNotFound = failure(404, "browser_not_found", "This browser isn't in the list.");
const onlyWithAddress = failure(403, "address_needed", "Only a page opened with the address of the terminal can remember a browser.");
const tooMany = failure(409, "too_many_browsers", "There are already 20 remembered browsers. Remove one first.");
const invalidKey = failure(400, "invalid_key", "This isn't a public key of the type P-256.");
const invalidName = failure(400, "invalid_name", "The name must have 1 to 80 characters that can be seen.");
// The same for everything that can be wrong, so the answer says nothing about the list.
const refused = failure(403, "browser_refused", "This browser can't enter. Open the address that the server showed when it started.");

const fieldsOf = (body: unknown): Readonly<Record<string, unknown>> => (typeof body === "object" && body !== null ? { ...body } : {});
const isId = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;

export const numberPath = "/api/entry/number";
export const enterPath = "/api/entry";

export type EntryOptions = { readonly browsers: Browsers; readonly proofs: KeyProofs; readonly server: string };

// The only routes without a token.
export const entryRoutes = ({ browsers, proofs, server }: EntryOptions): readonly OpenRoute[] => [
  { pattern: numberPath, answer: () => ({ status: 200, body: { server, number: proofs.number() } satisfies EntryNumberAnswer }) },
  {
    pattern: enterPath,
    answer: ({ origin, body }) => {
      const { browser, number, signature } = fieldsOf(body);
      if (!isId(browser) || typeof number !== "string" || typeof signature !== "string") return failures.invalidBody;
      const key = browsers.keyOf(browser);
      const isRight = key !== null && key.origin === origin && proofs.accepts({ number, signature, signed: signedText(server, origin, number), publicKey: key.publicKey });
      return isRight ? { status: 200, body: { token: browsers.enter(browser) } satisfies EnterAnswer } : refused;
    },
  },
];

function add(browsers: Browsers, { asker, origin, body }: AskedRequest): Answer {
  const { publicKey, name } = fieldsOf(body);
  if (typeof publicKey !== "string" || typeof name !== "string") return failures.invalidBody;
  if (asker.kind !== "address" || origin === null) return onlyWithAddress;
  const key = publicKeyOf(publicKey);
  if (!key) return invalidKey;
  if (!isBrowserName(name)) return invalidName;
  const added = browsers.add(asker, { publicKey: key, origin, name });
  if (added.kind === "tooMany") return tooMany;
  if (added.kind === "onlyWithAddress") return onlyWithAddress;
  return { status: added.kind === "added" ? 201 : 200, body: { browser: added.browser, token: added.token } satisfies AddBrowserAnswer };
}

export const browserRoutes = (browsers: Browsers): readonly AskedRoute[] => [
  { method: "GET", pattern: "/api/browsers", answer: ({ asker }) => ({ status: 200, body: { askedBy: asker.kind, browsers: browsers.list(asker) } satisfies BrowsersView }) },
  { method: "POST", pattern: "/api/browsers", answer: (request) => add(browsers, request) },
  {
    method: "POST",
    pattern: "/api/browsers/seen",
    answer: ({ asker, body }) => {
      const { upTo } = fieldsOf(body);
      if (!isId(upTo)) return failures.invalidBody;
      return browsers.see(asker, upTo) === "seen" ? { status: 204 } : browserNotFound;
    },
  },
  { method: "POST", pattern: "/api/browsers/remove-all", answer: ({ asker }) => ({ status: 200, body: browsers.removeAll(asker) satisfies RemoveBrowserAnswer }) },
  {
    method: "POST",
    pattern: "/api/browsers/:browser/remove",
    answer: ({ asker, parameters }) => {
      const browser = Number(/^[1-9]\d{0,9}$/.exec(parameters["browser"] ?? "")?.[0]);
      const removed = isId(browser) ? browsers.remove(asker, browser) : ({ kind: "notFound" } as const);
      return removed.kind === "removed" ? { status: 200, body: { token: removed.token } satisfies RemoveBrowserAnswer } : browserNotFound;
    },
  },
];
