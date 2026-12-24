import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer, STATUS_CODES, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { applicationProtocol, refusePlace, refuseRequestToken, refuseSocketToken, type Access } from "../security/access.ts";
import { createToken } from "../security/token.ts";
import { failures, policyWithStyleNonce, refusals, securityHeaders } from "./answers.ts";
import { readBody } from "./body.ts";
import type { Page } from "./page.ts";
import { findRoutes, sessionRoute, type Answer, type Parameters, type Route, type SocketRoute } from "./routes.ts";

const listeningAddress = "127.0.0.1";
const longestMessage = 64 * 1024;

export type LogEntry = {
  readonly method: string;
  readonly route: string;
  readonly status: number;
};

export type ServerOptions = {
  readonly port: number;
  readonly access: Access;
  readonly page: Page;
  readonly routes: readonly Route[];
  readonly sockets: readonly SocketRoute[];
  readonly log: (entry: LogEntry) => void;
};

export type RunningServer = {
  readonly address: string;
  readonly port: number;
  readonly close: () => Promise<void>;
};

type Outcome = Answer & { readonly route: string; readonly type?: string; readonly headers?: Readonly<Record<string, string>> };

export const createAccess = (allowedOrigins: readonly string[], token = createToken()): Access => ({ allowedOrigins, token });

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

async function apiOutcome(routes: readonly Route[], request: IncomingMessage, method: string): Promise<Outcome> {
  const found = findRoutes(routes, pathOf(request));
  const [first] = found;
  if (!first) return { ...failures.notFound, route: "unknown" };
  const { route, parameters } = found.find((candidate) => candidate.route.method === method) ?? {};
  if (!route || !parameters) return { ...failures.wrongMethod, route: first.route.pattern };
  const body = method === "POST" ? await readBody(request) : { value: undefined };
  if ("refusal" in body) return { ...body.refusal, route: route.pattern };
  const query = new URLSearchParams(request.url?.split("?").slice(1).join("?"));
  return { ...(await route.answer({ parameters, query, body: body.value })), route: route.pattern };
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

export async function startServer({ port, access, page, routes, sockets, log }: ServerOptions): Promise<RunningServer> {
  const allRoutes = [sessionRoute, ...routes];
  const webSockets = new WebSocketServer({ noServer: true, maxPayload: longestMessage, perMessageDeflate: false, handleProtocols: () => applicationProtocol });

  async function outcomeOf(request: IncomingMessage, method: string): Promise<Outcome> {
    const isApi = pathOf(request).startsWith("/api/");
    const refusal = refusePlace(request.rawHeaders, access, !readsOnly(method)) ?? (isApi ? refuseRequestToken(request.rawHeaders, access) : null);
    if (refusal) return { ...refusals[refusal], route: "refused" };
    return isApi ? apiOutcome(allRoutes, request, method) : pageOutcome(page, method, pathOf(request));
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
    const refusal = refusePlace(request.rawHeaders, access, true) ?? refuseSocketToken(request.rawHeaders, access);
    const [found] = findRoutes(sockets, pathOf(request));
    if (refusal || !found) {
      const refused = refusal ? refusals[refusal] : failures.notFound;
      refuseUpgrade(socket, refused);
      log({ method, route: refusal ? "refused" : "unknown", status: refused.status });
      return;
    }
    webSockets.handleUpgrade(request, socket, head, (webSocket) => {
      webSocket.on("error", () => webSocket.terminate());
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
