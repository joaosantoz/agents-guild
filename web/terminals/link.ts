import type { TerminalInput, TerminalNotice } from "../../contract/terminal.ts";

const retryDelays = [1000, 2000, 5000];
const longestRetryDelay = 10_000;
const longestInput = 8000;
const patience = 2000;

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
  readonly now: () => number;
  readonly onNotSent: (keys: string) => void;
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

const escape = String.fromCodePoint(27);
const bell = String.fromCodePoint(7);
const automaticSequences = [
  String.raw`\[[IO]`,
  String.raw`\[<(?:3[2-9]|[4-9]\d|\d{3});\d+;\d+[Mm]`,
  String.raw`\[[?>]?[\d;]*c`,
  String.raw`\[\??[\d;]*(?:[nR]|\$y)`,
  String.raw`\[[468];\d+;\d+t`,
  String.raw`\]\d+;[ -~]*(?:${bell}|${escape}\\)`,
  String.raw`P[ -~]*${escape}\\`,
];
export const automatic = new RegExp(`^(?:${escape}(?:${automaticSequences.join("|")}))+$`);

function piecesOf(data: string): readonly string[] {
  if (data.length <= longestInput) return [data];
  const last = data.charCodeAt(longestInput - 1);
  const end = last >= 0xd800 && last <= 0xdbff ? longestInput - 1 : longestInput;
  return [data.slice(0, end), ...piecesOf(data.slice(end))];
}

export function followTerminal({ open, sessionStatus, after, now, onNotSent, size, onReset, onBytes, onStatus }: LinkOptions): Link {
  let status: LinkStatus = "connecting";
  let channel: Channel | null = null;
  let failures = 0;
  let attempt = 0;
  let isStopped = false;
  let beat = { number: 0, at: -Infinity, fresh: 0 };
  let held: readonly string[] = [];

  const change = (next: LinkStatus) => {
    status = next;
    onStatus(next);
  };

  const send = (message: TerminalInput) => channel?.send(JSON.stringify(message));

  const sendKeys = (data: string) => piecesOf(data).forEach((piece) => send({ type: "input", data: piece, beat: beat.number }));

  const lose = (keys: string) => {
    onNotSent(keys);
    send({ type: "seen" });
  };

  const dropHeld = () => {
    if (held.length) lose(held.join(""));
    held = [];
  };

  const ask = (current: number) => {
    send({ type: "ping" });
    const asked = beat.number;
    after(patience, () => {
      if (current !== attempt || isStopped || beat.number !== asked || !held.length) return;
      dropHeld();
      channel?.close();
    });
  };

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
    let reason: Extract<TerminalNotice, { type: "closed" }>["reason"] | null = null;
    const isCurrent = () => current === attempt && !isStopped;
    beat = { number: 0, at: -Infinity, fresh: 0 };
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
        if (!isCurrent()) return;
        const notice = JSON.parse(text) as TerminalNotice;
        if (notice.type === "closed") reason = notice.reason;
        if (notice.type === "notSent") {
          lose(`${notice.keys}${held.join("")}`);
          held = [];
        }
        if (notice.type !== "beat") return;
        beat = { number: notice.number, at: now(), fresh: notice.freshMilliseconds };
        const waiting = held;
        held = [];
        waiting.forEach(sendKeys);
      },
      onClose: () => {
        if (!isCurrent()) return;
        channel = null;
        dropHeld();
        if (reason === "finished" || reason === "detached") return change(reason);
        void retry(current);
      },
    });
  };

  start();
  return {
    type: (data) => {
      if (status !== "connected") return;
      if (automatic.test(data)) return sendKeys(data);
      if (!held.length && now() - beat.at < beat.fresh) return sendKeys(data);
      held = [...held, data];
      if (held.length === 1) ask(attempt);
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
