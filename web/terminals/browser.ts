import type { LinkOptions } from "./link.ts";

export type Target = {
  readonly address: string;
  readonly createdAtMilliseconds: number;
};

export function terminalAt(place: { readonly host: string; readonly protocol: string }, token: string, { address, createdAtMilliseconds }: Target): Pick<LinkOptions, "open" | "sessionStatus" | "after" | "now"> {
  const url = `${place.protocol === "https:" ? "wss" : "ws"}://${place.host}/api/terminals/${encodeURIComponent(address)}/${createdAtMilliseconds}`;
  return {
    open: ({ onBytes, onNotice, onOpen, onClose }) => {
      const socket = new WebSocket(url, ["agents-guild", `token.${token}`]);
      socket.binaryType = "arraybuffer";
      socket.addEventListener("open", onOpen);
      socket.addEventListener("message", ({ data }) => (typeof data === "string" ? onNotice(data) : onBytes(new Uint8Array(data))));
      socket.addEventListener("close", onClose);
      return {
        send: (text) => {
          if (socket.readyState === WebSocket.OPEN) socket.send(text);
        },
        close: () => socket.close(),
      };
    },
    sessionStatus: async () => (await fetch("/api/session", { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) })).status,
    after: (milliseconds, run) => void setTimeout(run, milliseconds),
    now: () => performance.now(),
  };
}
