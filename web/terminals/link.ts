import type { TerminalInput, TerminalNotice } from "../../contract/terminal.ts";

const retryDelays = [1000, 2000, 5000];
const longestRetryDelay = 10_000;
const longestInput = 8000;

export type LinkStatus = "connecting" | "connected" | "reconnecting" | "finished" | "detached" | "refused";

export type Size = { readonly columns: number; readonly rows: number };

export type Channel = {
  readonly send: (text: string) => void;
  readonly close: () => void;
};

export type LinkOptions = {
  readonly open: (listeners: { readonly onBytes: (bytes: Uint8Array) => void; readonly onNotice: (text: string) => void; readonly onOpen: () => void; readonly onClose: () => void }) => Channel;
  readonly sessionStatus: () => Promise<number>;
  readonly after: (milliseconds: number, run: () => void) => void;
  readonly size: () => Size;
  readonly onReset: () => void;
  readonly onBytes: (bytes: Uint8Array) => void;
  readonly onStatus: (status: LinkStatus) => void;
};

export type Link = {
  readonly type: (data: string) => void;
  readonly resize: (size: Size) => void;
  readonly reconnect: () => void;
  readonly stop: () => void;
};

function piecesOf(data: string): readonly string[] {
  if (data.length <= longestInput) return [data];
  const last = data.charCodeAt(longestInput - 1);
  const end = last >= 0xd800 && last <= 0xdbff ? longestInput - 1 : longestInput;
  return [data.slice(0, end), ...piecesOf(data.slice(end))];
}

export function followTerminal({ open, sessionStatus, after, size, onReset, onBytes, onStatus }: LinkOptions): Link {
  let status: LinkStatus = "connecting";
  let channel: Channel | null = null;
  let failures = 0;
  let attempt = 0;
  let isStopped = false;

  const change = (next: LinkStatus) => {
    status = next;
    onStatus(next);
  };

  const send = (message: TerminalInput) => channel?.send(JSON.stringify(message));

  const retry = async (current: number) => {
    change("reconnecting");
    const answer = await sessionStatus().catch(() => null);
    if (isStopped || current !== attempt) return;
    if (answer === 401) return change("refused");
    after(retryDelays[failures] ?? longestRetryDelay, () => {
      if (current === attempt && !isStopped) start();
    });
    failures += 1;
  };

  const start = () => {
    attempt += 1;
    const current = attempt;
    let hasBytes = false;
    let reason: TerminalNotice["reason"] | null = null;
    const isCurrent = () => current === attempt && !isStopped;
    channel = open({
      onOpen: () => {
        if (isCurrent()) send({ type: "resize", ...size() });
      },
      onBytes: (bytes) => {
        if (!isCurrent()) return;
        if (!hasBytes) {
          hasBytes = true;
          failures = 0;
          onReset();
          change("connected");
        }
        onBytes(bytes);
      },
      onNotice: (text) => {
        reason = (JSON.parse(text) as TerminalNotice).reason;
      },
      onClose: () => {
        if (!isCurrent()) return;
        channel = null;
        if (reason === "finished" || reason === "detached") return change(reason);
        void retry(current);
      },
    });
  };

  start();
  return {
    type: (data) => {
      if (status !== "connected") return;
      piecesOf(data).forEach((piece) => send({ type: "input", data: piece }));
    },
    resize: (next) => void send({ type: "resize", ...next }),
    reconnect: () => {
      if (status !== "detached") return;
      change("connecting");
      start();
    },
    stop: () => {
      isStopped = true;
      channel?.close();
    },
  };
}
