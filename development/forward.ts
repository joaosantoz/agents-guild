import { request as ask, type IncomingMessage, type ServerResponse } from "node:http";
import { connect } from "node:net";
import type { Duplex } from "node:stream";
import { failure } from "../server/http/answers.ts";
import { refuseUpgrade, write } from "../server/http/server.ts";

const address = "127.0.0.1";
const restarting = failure(502, "server_restarting", "The server is starting again. Try again in a moment.");

export function forwardRequest(request: IncomingMessage, response: ServerResponse, port: number | null): void {
  if (port === null) {
    write(response, { ...restarting, route: "restarting" });
    return;
  }
  const { method, url: path } = request;
  const forwarded = ask({ host: address, port, method, path, headers: request.rawHeaders, setHost: false, agent: false }, (answer) => {
    response.writeHead(answer.statusCode ?? 502, answer.rawHeaders);
    answer.on("error", () => response.destroy());
    answer.pipe(response);
  });
  forwarded.on("error", () => {
    if (response.headersSent) response.destroy();
    if (!response.headersSent) write(response, { ...restarting, route: "restarting" });
  });
  response.on("close", () => forwarded.destroy());
  request.pipe(forwarded);
}

export function forwardUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer, port: number | null): void {
  if (port === null) {
    refuseUpgrade(socket, restarting);
    return;
  }
  const { method, url, rawHeaders } = request;
  const lines = rawHeaders.flatMap((name, index) => (index % 2 === 0 ? [`${name}: ${rawHeaders[index + 1]}`] : []));
  const server = connect(port, address);
  server.on("error", () => socket.destroy());
  server.on("close", () => socket.destroy());
  socket.on("close", () => server.destroy());
  server.write(Buffer.from([`${method} ${url} HTTP/1.1`, ...lines, "", ""].join("\r\n"), "latin1"));
  server.write(head);
  server.pipe(socket);
  socket.pipe(server);
}
