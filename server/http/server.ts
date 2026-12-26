import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer, STATUS_CODES, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { applicationProtocol, entryOfRequest, entryOfSocket, refusePlace, valuesOf, type Access } from "../security/access.ts";
import { failures, policyWithStyleNonce, refusals, securityHeaders } from "./answers.ts";
import { readBody, readBytes } from "./body.ts";
import { EndableSocket } from "./endable-socket.ts";
import type { Entry } from "../security/entries.ts";
import type { Page } from "./page.ts";
import { findRoutes, sessionRoute, type Answer, type AskedRoute, type OpenRoute, type Parameters, type SocketRoute } from "./routes.ts";

export { createAccess } from "../security/access.ts";
export { createKeyProofs } from "../security/key-proofs.ts";
export { createToken } from "../security/token.ts";

const listeningAddress = "127.0.0.1";
const longestMessage = 64 * 1024;
const longestOpenBody = 4 * 1024;

export type LogEntry = {
  readonly method: string;
  readonly route: string;
  readonly status: number;
};

export type ServerOptions = {
  readonly port: number;
  readonly access: Access;
  readonly page: Page;
  readonly routes: readonly AskedRoute[];
  readonly openRoutes?: readonly OpenRoute[];
  readonly sockets: readonly SocketRoute[];
  readonly log: (entry: LogEntry) => void;
};

export type RunningServer = {
  readonly address: string;
  readonly port: number;
  readonly close: () => Promise<void>;
};

type Outcome = Answer & { readonly route: string };

export const readsOnly = (method: string) => method === "GET" || method === "HEAD";

export const pathOf = (request: IncomingMessage) => request.url?.split("?")[0] ?? "";

export const noncePlace = "{style-nonce}";

export function withStyleNonce(html: string): Pick<Outcome, "body" | "headers"> {
  const nonce = randomBytes(16).toString("base64");
  return { body: Buffer.from(html.replaceAll(noncePlace, nonce)), headers: policyWithStyleNonce(nonce) };
}

function pageOutcome(page: Page, method: string, path: string): Outcome {
  const file = page.get(path);
  if (!file) return { ...failures.notFound, route: "unknown" };
  if (!readsOnly(method)) return { ...failures.wrongMethod, route: "page" };
  const served = { status: 200, body: file.content, type: file.type, route: "page" };
  if (!file.type.startsWith("text/html")) return served;
  return { ...served, ...withStyleNonce(file.content.toString()) };
}

const refusedToken: Outcome = { ...refusals.token, route: "refused" };

const originOf = (request: IncomingMessage) => valuesOf(request.rawHeaders, "origin")[0] ?? null;

async function openOutcome({ pattern, answer }: OpenRoute, request: IncomingMessage, origin: string): Promise<Outcome> {
  const body = await readBody(request, longestOpenBody);
  return { ...("refusal" in body ? body.refusal : answer({ body: body.value, origin })), route: pattern };
}

async function apiOutcome(routes: readonly AskedRoute[], request: IncomingMessage, method: string, { asker }: Entry, isAllowed: () => boolean): Promise<Outcome> {
  const found = findRoutes(routes, pathOf(request));
  const [first] = found;
  if (!first) return { ...failures.notFound, route: "unknown" };
  const { route, parameters } = found.find((candidate) => candidate.route.method === method) ?? {};
  if (!route || !parameters) return { ...failures.wrongMethod, route: first.route.pattern };
  const body = method === "POST" ? await (route.bytes ? readBytes(request, route.bytes) : readBody(request)) : { value: undefined };
  // The body can take long, and the entry can end meanwhile.
  if (!isAllowed()) return refusedToken;
  if ("refusal" in body) return { ...body.refusal, route: route.pattern };
  const query = new URLSearchParams(request.url?.split("?").slice(1).join("?"));
  return { ...(await route.answer({ parameters, query, body: body.value, asker, origin: originOf(request) })), route: route.pattern };
}

export function write(response: ServerResponse, { status, body, type, headers }: Outcome): void {
  const content = body === undefined || Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
  response.writeHead(status, {
    ...securityHeaders,
    ...headers,
    ...(content ? { "Content-Type": type ?? "application/json; charset=utf-8", "Content-Length": content.length } : {}),
    ...(status >= 400 ? { Connection: "close" } : {}),
  });
  response.end(content);
}

export function refuseUpgrade(socket: Duplex, { status, body }: Answer): void {
  const content = JSON.stringify(body);
  const headers = { ...securityHeaders, Connection: "close", "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(content) };
  const lines = Object.entries(headers).map(([name, value]) => `${name}: ${value}`);
  socket.once("finish", () => socket.destroy());
  socket.end([`HTTP/1.1 ${status} ${STATUS_CODES[status]}`, ...lines, "", content].join("\r\n"));
}

const accept = async (webSocket: WebSocket, { route, parameters }: { readonly route: SocketRoute; readonly parameters: Parameters }) => route.accept(webSocket, parameters);

export async function startServer({ port, access, page, routes, openRoutes = [], sockets, log }: ServerOptions): Promise<RunningServer> {
  const allRoutes = [sessionRoute, ...routes];
  const webSockets = new WebSocketServer({ WebSocket: EndableSocket, noServer: true, maxPayload: longestMessage, perMessageDeflate: false, handleProtocols: () => applicationProtocol });

  async function outcomeOf(request: IncomingMessage, method: string): Promise<Outcome> {
    const refusal = refusePlace(request.rawHeaders, access, !readsOnly(method));
    if (refusal) return { ...refusals[refusal], route: "refused" };
    if (!pathOf(request).startsWith("/api/")) return pageOutcome(page, method, pathOf(request));
    const origin = originOf(request);
    const open = method === "POST" && origin !== null ? openRoutes.find(({ pattern }) => pattern === pathOf(request)) : undefined;
    if (open && origin !== null) return openOutcome(open, request, origin);
    const entry = entryOfRequest(request.rawHeaders, access);
    return entry ? apiOutcome(allRoutes, request, method, entry, () => access.entries.isOpen(entry)) : refusedToken;
  }

  async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const method = request.method ?? "";
    const outcome = await outcomeOf(request, method).catch((): Outcome => ({ ...failures.unexpected, route: "failed" }));
    write(response, outcome);
    log({ method, route: outcome.route, status: outcome.status });
  }

  function upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    socket.on("error", () => socket.destroy());
    const method = request.method ?? "";
    const place = refusePlace(request.rawHeaders, access, true);
    const entry = place ? null : entryOfSocket(request.rawHeaders, access);
    const refusal = place ?? (entry ? null : "token");
    const [found] = findRoutes(sockets, pathOf(request));
    if (!entry || !found) {
      const refused = refusal ? refusals[refusal] : failures.notFound;
      refuseUpgrade(socket, refused);
      log({ method, route: refusal ? "refused" : "unknown", status: refused.status });
      return;
    }
    webSockets.handleUpgrade(request, socket, head, (webSocket) => {
      webSocket.on("error", () => webSocket.terminate());
      webSocket.once("close", access.entries.hold(entry, webSocket));
      log({ method, route: found.route.pattern, status: 101 });
      accept(webSocket, found).catch(() => {
        webSocket.close(1011);
        log({ method, route: found.route.pattern, status: failures.unexpected.status });
      });
    });
  }

  const server = createServer((request, response) => void answer(request, response).catch(() => response.destroy()));
  const connections = new Set<Socket>();
  server.on("upgrade", upgrade);
  server.on("connection", (socket) => {
    connections.add(socket);
    socket.once("close", () => connections.delete(socket));
  });
  server.listen(port, listeningAddress);
  await once(server, "listening");
  const listening = server.address() as AddressInfo;

  return {
    address: listening.address,
    port: listening.port,
    close: async () => {
      const closed = once(server, "close");
      server.close();
      connections.forEach((socket) => socket.destroy());
      await closed;
    },
  };
}
