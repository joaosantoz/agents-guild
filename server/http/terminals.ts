import type { RawData, WebSocket } from "ws";
import type { TerminalInput, TerminalNotice } from "../../contract/terminal.ts";
import type { Attachment, TerminalSize, View, viewsOf } from "../core/terminals/views.ts";
import type { SocketRoute } from "./routes.ts";

const mostWaitingBytes = 4 * 1024 * 1024;
const mostCells = 1000;

export type TerminalSockets = {
  readonly route: SocketRoute;
  readonly closeAll: () => void;
};

const isCellCount = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 1 && Number(value) <= mostCells;

function inputOf(data: RawData, isBinary: boolean): TerminalInput | null {
  if (isBinary) return null;
  try {
    const message = JSON.parse(data.toString());
    if (message?.type === "input" && typeof message.data === "string") return { type: "input", data: message.data };
    if (message?.type === "resize" && isCellCount(message.columns) && isCellCount(message.rows)) return { type: "resize", columns: message.columns, rows: message.rows };
    return null;
  } catch {
    return null;
  }
}

export function createTerminalSockets(viewOf: ReturnType<typeof viewsOf>): TerminalSockets {
  const attachments = new Set<Attachment>();

  function serve(socket: WebSocket, view: View): void {
    let size: TerminalSize | null = null;
    let attachment: Attachment | null = null;
    let hasOutput = false;
    let isPaused = false;

    const finish = (reason: TerminalNotice["reason"]) => {
      socket.send(JSON.stringify({ type: "closed", reason } satisfies TerminalNotice), () => undefined);
      socket.close(1000);
    };

    const forward = (bytes: Uint8Array) => {
      hasOutput = true;
      socket.send(bytes, () => {
        if (!isPaused || socket.bufferedAmount >= mostWaitingBytes) return;
        isPaused = false;
        attachment?.resume();
      });
      if (isPaused || socket.bufferedAmount < mostWaitingBytes) return;
      isPaused = true;
      attachment?.pause();
    };

    const start = async () => {
      const attach = await view();
      if (socket.readyState !== socket.OPEN || size === null) return;
      if (attach === null) return finish("finished");
      const opened = attach(size, forward);
      attachment = opened;
      attachments.add(opened);
      void opened.ended.then((reason) => {
        attachments.delete(opened);
        if (socket.readyState === socket.OPEN) finish(reason);
      });
    };

    socket.on("message", (data, isBinary) => {
      const input = inputOf(data, isBinary);
      if (input === null) return socket.close(1008);
      if (input.type === "input") return void (hasOutput && !isPaused && attachment?.write(input.data));
      const isFirst = size === null;
      size = { columns: input.columns, rows: input.rows };
      if (isFirst) return void start().catch(() => finish("lost"));
      attachment?.resize(size);
    });
    socket.once("close", () => attachment?.close());
  }

  return {
    route: {
      pattern: "/api/terminals/:address/:createdAt",
      accept: (socket, { address = "", createdAt = "" }) => {
        const view = viewOf(address, createdAt);
        if (view === null) return socket.close(1008);
        serve(socket, view);
      },
    },
    closeAll: () => attachments.forEach((attachment) => attachment.close()),
  };
}
