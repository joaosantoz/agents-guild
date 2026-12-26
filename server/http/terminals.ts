import type { RawData, WebSocket } from "ws";
import type { TerminalInput, TerminalNotice } from "../../contract/terminal.ts";
import { freshLinkMilliseconds, isKey, type TerminalSize, type View, type Viewed, type viewsOf } from "../core/terminals/views.ts";
import type { SocketRoute } from "./routes.ts";

const mostWaitingBytes = 4 * 1024 * 1024;
const mostCells = 1000;
const beatEvery = 1000;
const typingLasts = 10_000;
const mostLostLength = 200;

export type TerminalSockets = {
  readonly route: SocketRoute;
  readonly closeAll: () => void;
};

const isCellCount = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 1 && Number(value) <= mostCells;

function inputOf(data: RawData, isBinary: boolean): TerminalInput | null {
  if (isBinary) return null;
  try {
    const message = JSON.parse(data.toString());
    if (message?.type === "input" && typeof message.data === "string" && typeof message.beat === "number") return { type: "input", data: message.data, beat: message.beat };
    if (message?.type === "ping" || message?.type === "seen") return { type: message.type };
    if (message?.type === "resize" && isCellCount(message.columns) && isCellCount(message.rows)) return { type: "resize", columns: message.columns, rows: message.rows };
    return null;
  } catch {
    return null;
  }
}

export type Clock = {
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
};

const realClock: Clock = {
  now: () => performance.now(),
  after: (milliseconds, run) => {
    const timer = setTimeout(run, milliseconds);
    return () => clearTimeout(timer);
  },
};

export function createTerminalSockets(viewOf: ReturnType<typeof viewsOf>, onError: (error: unknown) => void, { now, after }: Clock = realClock): TerminalSockets {
  const attachments = new Set<Viewed>();

  function serve(socket: WebSocket, view: View): void {
    let size: TerminalSize | null = null;
    let attachment: Viewed | null = null;
    let hasOutput = false;
    let isPaused = false;
    let isRefusing = false;
    let lostWhilePaused = "";
    let number = 0;
    let typedAt = -Infinity;
    let beats: readonly { readonly number: number; readonly at: number }[] = [];
    let cancelBeat: (() => void) | null = null;

    const tell = (notice: TerminalNotice) => socket.send(JSON.stringify(notice), () => undefined);

    const beat = () => {
      number += 1;
      beats = [...beats.filter(({ at }) => now() - at <= freshLinkMilliseconds + beatEvery), { number, at: now() }];
      tell({ type: "beat", number, freshMilliseconds: freshLinkMilliseconds });
    };

    const keepBeating = () => {
      if (cancelBeat) return;
      cancelBeat = after(beatEvery, () => {
        cancelBeat = null;
        if (now() - typedAt >= typingLasts) return;
        beat();
        keepBeating();
      });
    };

    const lose = (keys: string) => {
      isRefusing = true;
      tell({ type: "notSent", keys: keys.slice(0, mostLostLength) });
    };

    const type = (data: string, sentBeat: number) => {
      if (!hasOutput || !attachment) return;
      if (!isKey(data)) return void (isPaused || attachment.write(data, () => undefined));
      if (isPaused) return void (lostWhilePaused = (lostWhilePaused + data).slice(0, mostLostLength));
      const sentAt = beats.find((candidate) => candidate.number === sentBeat)?.at;
      if (isRefusing || sentAt === undefined || now() - sentAt > freshLinkMilliseconds + beatEvery) return lose(data);
      attachment.write(data, () => lose(data));
    };

    const finish = (reason: Extract<TerminalNotice, { type: "closed" }>["reason"]) => {
      tell({ type: "closed", reason });
      socket.close(1000);
    };

    const forward = (bytes: Uint8Array) => {
      hasOutput = true;
      socket.send(bytes, () => {
        if (!isPaused || socket.bufferedAmount >= mostWaitingBytes) return;
        isPaused = false;
        if (lostWhilePaused) lose(lostWhilePaused);
        lostWhilePaused = "";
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

    const receive = (data: RawData, isBinary: boolean) => {
      const input = inputOf(data, isBinary);
      if (input === null) return socket.close(1008);
      if (input.type === "seen") return void (isRefusing = false);
      if (input.type === "ping" || input.type === "input") {
        if (input.type === "input") type(input.data, input.beat);
        else beat();
        if (input.type === "input" && !isKey(input.data)) return;
        typedAt = now();
        return keepBeating();
      }
      const isFirst = size === null;
      size = { columns: input.columns, rows: input.rows };
      if (isFirst) return void start().catch(() => finish("lost"));
      attachment?.resize(size);
    };

    // An error that leaves an event of the socket would end the server.
    socket.on("message", (data, isBinary) => {
      try {
        receive(data, isBinary);
      } catch (error) {
        onError(error);
        socket.close(1011);
      }
    });
    let hasLeft = false;
    const leave = () => {
      if (hasLeft) return;
      hasLeft = true;
      cancelBeat?.();
      attachment?.close();
    };
    socket.once("close", leave);
    // A key can be waiting for the answer of its machine, and must not be typed after the end.
    socket.once("ended", leave);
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
