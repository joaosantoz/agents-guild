import type { WebSocket } from "ws";
import type { ApplicationState } from "../../contract/state.ts";
import type { LiveAgents } from "../core/agents/live.ts";
import { mayBeWorkingIn } from "../core/workspaces/agents.ts";
import { acceptsTasks, type KnownWorkspaces, type LiveWorkspaces } from "../core/workspaces/live.ts";
import type { SocketRoute } from "./routes.ts";

const shortestInterval = 100;

export type StateSourceOptions = {
  readonly read: () => ApplicationState;
  readonly after: (milliseconds: number, run: () => void) => () => void;
};

export type StateSource = {
  readonly route: SocketRoute;
  readonly changed: () => void;
};

type Browser = {
  readonly socket: WebSocket;
  sent: string;
  isSending: boolean;
  isBehind: boolean;
};

function coderOf(known: KnownWorkspaces | null): ApplicationState["coder"] {
  if (known === null) return { kind: "off" };
  if (known.kind === "listed") return { kind: "ready" };
  return known;
}

export function applicationStateOf(agents: Omit<LiveAgents, "stop">, workspaces: Pick<LiveWorkspaces, "known"> | null, team: ApplicationState["team"] = null, board: ApplicationState["board"] = null, rooms: ApplicationState["rooms"] = null, notes: ApplicationState["notes"] = null, inbox: ApplicationState["inbox"] = null, usage: ApplicationState["usage"] = null, awake: ApplicationState["awake"] = null, browsers: ApplicationState["browsers"] = null): ApplicationState {
  const list = agents.agents();
  const known = workspaces?.known() ?? null;
  const listed = known?.kind === "listed" ? known.workspaces : [];
  return {
    terminals: agents.connection(),
    coder: coderOf(known),
    agents: list,
    workspaces: listed.map((workspace) => ({ ...workspace, acceptsTasks: acceptsTasks(workspace, agents.machineState(workspace.machine)), mayBeWorking: mayBeWorkingIn(list, workspace.machine) })),
    team,
    board,
    rooms,
    notes,
    usage,
    inbox,
    awake,
    browsers,
  };
}

export function createStateSource({ read, after }: StateSourceOptions): StateSource {
  const browsers = new Set<Browser>();
  let isWaiting = false;
  let hasChanged = false;

  const send = (browser: Browser, text: string) => {
    if (browser.isSending) {
      browser.isBehind = true;
      return;
    }
    if (browser.sent === text) return;
    browser.sent = text;
    browser.isSending = true;
    browser.socket.send(text, () => {
      const { isBehind } = browser;
      browser.isSending = false;
      browser.isBehind = false;
      if (isBehind) changed();
    });
  };

  const changed = () => {
    hasChanged = browsers.size > 0;
    if (isWaiting || !hasChanged) return;
    hasChanged = false;
    isWaiting = true;
    after(shortestInterval, () => {
      isWaiting = false;
      if (hasChanged) changed();
    });
    const text = JSON.stringify(read());
    browsers.forEach((browser) => send(browser, text));
  };

  return {
    changed,
    route: {
      pattern: "/api/state",
      accept: (socket) => {
        const browser: Browser = { socket, sent: "", isSending: false, isBehind: false };
        browsers.add(browser);
        socket.once("close", () => browsers.delete(browser));
        send(browser, JSON.stringify(read()));
      },
    },
  };
}
