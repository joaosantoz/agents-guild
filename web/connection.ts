import { imageBodyType } from "../contract/images.ts";
import type { ApplicationState } from "../contract/state.ts";

const retryDelays = [1000, 2000, 5000];
const longestRetryDelay = 10_000;

export type Connection = "connecting" | "connected" | "reconnecting" | "refused";

type Listeners = {
  readonly onText: (text: string) => void;
  readonly onClose: () => void;
};

export type ServerOptions = {
  readonly open: (listeners: Listeners) => void;
  readonly sessionStatus: () => Promise<number>;
  readonly after: (milliseconds: number, run: () => void) => void;
  readonly onState: (state: ApplicationState) => void;
  readonly onConnection: (connection: Connection) => void;
};

export function followServer({ open, sessionStatus, after, onState, onConnection }: ServerOptions): void {
  let failures = 0;

  const retry = async () => {
    onConnection("reconnecting");
    const status = await sessionStatus().catch(() => null);
    if (status === 401) {
      onConnection("refused");
      return;
    }
    after(retryDelays[failures] ?? longestRetryDelay, start);
    failures += 1;
  };

  const start = () => {
    open({
      onText: (text) => {
        failures = 0;
        onConnection("connected");
        onState(JSON.parse(text));
      },
      onClose: () => void retry(),
    });
  };

  start();
}

export type Ask = (path: string, body?: unknown) => Promise<Response>;

export function askServer(path: string, token: string, body?: unknown): Promise<Response> {
  const authorization = { Authorization: `Bearer ${token}` };
  if (body === undefined) return fetch(path, { headers: authorization });
  if (body instanceof Blob) return fetch(path, { method: "POST", headers: { ...authorization, "Content-Type": imageBodyType }, body });
  return fetch(path, { method: "POST", headers: { ...authorization, "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

export function serverAt(place: { readonly host: string; readonly protocol: string }, token: string): Pick<ServerOptions, "open" | "sessionStatus" | "after"> {
  return {
    open: ({ onText, onClose }) => {
      const socket = new WebSocket(`${place.protocol === "https:" ? "wss" : "ws"}://${place.host}/api/state`, ["agents-guild", `token.${token}`]);
      socket.addEventListener("message", ({ data }) => onText(String(data)));
      socket.addEventListener("close", onClose);
    },
    sessionStatus: async () => (await fetch("/api/session", { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) })).status,
    after: (milliseconds, run) => void setTimeout(run, milliseconds),
  };
}
