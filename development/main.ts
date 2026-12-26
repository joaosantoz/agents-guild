import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Socket } from "node:net";
import type { Duplex } from "node:stream";
import { fileURLToPath } from "node:url";
import { addressText, configurationAt, defaultConfigurationPath, explainAndExit, StartError } from "../server/configuration.ts";
import { failures, refusals } from "../server/http/answers.ts";
import { pathOf, readsOnly, refuseUpgrade, write } from "../server/http/server.ts";
import { refusePlace } from "../server/security/access.ts";
import { createToken } from "../server/security/token.ts";
import { followChanges } from "./changes.ts";
import { followChild } from "./child.ts";
import { forwardRequest, forwardUpgrade } from "./forward.ts";
import { openPage } from "./page.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const environment = { ...process.env };
const quietFor = 300;
const longestStop = 10_000;

const tell = (text: string) => console.error(text);
const tellFailure = (error: unknown) => tell(`The page failed: ${error instanceof Error ? error.message : "unknown error"}`);
const isPath = ({ url = "" }: IncomingMessage) => /^\/(?!\/)/.test(url);
const isApi = (request: IncomingMessage) => pathOf(request).startsWith("/api/");

async function start(path: string): Promise<void> {
  const read = await configurationAt(path);
  const { port, allowedOrigins } = read.configuration;
  if (read.warning) tell(read.warning);
  const token = createToken();
  const showAddress = (shown: string) => console.log(addressText(read, shown));
  const server = createServer();
  server.listen(port, "127.0.0.1");
  await once(server, "listening").catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "EADDRINUSE") throw new StartError(`port: ${port} is in use by another program.`);
    throw error;
  });
  const page = await openPage(root, allowedOrigins);
  const child = followChild({ file: fileURLToPath(new URL("server.ts", import.meta.url)), configuration: path, environment, token, onNewToken: showAddress, longestStop, tell });

  async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const reads = readsOnly(request.method ?? "");
    const refusal = refusePlace(request.rawHeaders, { allowedOrigins }, !reads);
    if (refusal) write(response, { ...refusals[refusal], route: "refused" });
    else if (!isPath(request)) write(response, { ...failures.notFound, route: "unknown" });
    else if (isApi(request)) forwardRequest(request, response, child.port());
    else if (reads) await page.answer(request, response);
    else write(response, { ...failures.wrongMethod, route: "page" });
  }

  function upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    socket.on("error", () => socket.destroy());
    const refusal = refusePlace(request.rawHeaders, { allowedOrigins }, true);
    if (refusal) refuseUpgrade(socket, refusals[refusal]);
    else if (!isPath(request)) refuseUpgrade(socket, failures.notFound);
    else if (isApi(request)) forwardUpgrade(request, socket, head, child.port());
    else if (pathOf(request) === "/") page.upgrade(request, socket, head);
    else refuseUpgrade(socket, failures.notFound);
  }

  const connections = new Set<Socket>();
  server.on("connection", (socket) => {
    connections.add(socket);
    socket.once("close", () => connections.delete(socket));
  });
  server.on("upgrade", upgrade);
  server.on("request", (request, response) => {
    answer(request, response).catch((error: unknown) => {
      tellFailure(error);
      if (response.headersSent) response.destroy();
      else write(response, { ...failures.unexpected, route: "failed" });
    });
  });
  const changes = followChanges({
    root,
    quietFor,
    onCode: () => void child.restart(),
    onPackages: () => tell("package-lock.json changed, so the server isn't started again. Stop this command with Ctrl+C, run npm ci and start it again."),
  });

  const stop = async () => {
    changes.stop();
    server.close();
    await child.stop();
    connections.forEach((socket) => socket.destroy());
    await page.close();
    process.exit(0);
  };
  let stopping: Promise<void> | null = null;
  (["SIGINT", "SIGTERM", "SIGHUP"] as const).forEach((signal) => process.on(signal, () => void (stopping ??= stop())));
  (["uncaughtException", "unhandledRejection"] as const).forEach((event) => process.on(event, tellFailure));
  void child.restart();
  showAddress(token);
}

await start(process.argv[2] ?? defaultConfigurationPath()).catch(explainAndExit);
