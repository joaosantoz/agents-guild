import { readFile, realpath } from "node:fs/promises";
import { createServer as createGate, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { createServer } from "vite";
import { failures, securityHeaders } from "../server/http/answers.ts";
import { noncePlace, pathOf, withStyleNonce, write } from "../server/http/server.ts";

export type LivePage = {
  readonly answer: (request: IncomingMessage, response: ServerResponse) => Promise<void>;
  readonly upgrade: (request: IncomingMessage, socket: Duplex, head: Buffer) => void;
  readonly close: () => Promise<void>;
};

const served = ["web", "contract", "node_modules"];

export async function openPage(root: string, allowedOrigins: readonly string[]): Promise<LivePage> {
  const gate = createGate();
  const vite = await createServer({
    configFile: join(root, "vite.config.ts"),
    root: join(root, "web"),
    envDir: false,
    appType: "custom",
    clearScreen: false,
    html: { cspNonce: noncePlace },
    server: {
      middlewareMode: true,
      hmr: { server: gate },
      cors: false,
      forwardConsole: false,
      allowedHosts: allowedOrigins.map((origin) => new URL(origin).hostname),
      fs: { strict: true, allow: await Promise.all(served.map((folder) => realpath(join(root, folder)))) },
    },
  });

  return {
    answer: async (request, response) => {
      const path = pathOf(request);
      if (path === "/") {
        const html = await vite.transformIndexHtml(path, await readFile(join(root, "web", "index.html"), "utf8"));
        write(response, { status: 200, type: "text/html; charset=utf-8", route: "page", ...withStyleNonce(html) });
        return;
      }
      const notFound = () => write(response, { ...failures.notFound, route: "unknown" });
      if (path.startsWith("/__")) {
        notFound();
        return;
      }
      Object.entries(securityHeaders).forEach(([name, value]) => response.setHeader(name, value));
      vite.middlewares(request, response, notFound);
    },
    upgrade: (request, socket, head) => void gate.emit("upgrade", request, socket, head),
    close: () => vite.close(),
  };
}
