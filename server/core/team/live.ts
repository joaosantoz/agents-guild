import { formatAddress, parseAddress } from "../ports/address.ts";
import type { SessionStore } from "../ports/sessions.ts";
import type { Bot, Project, Store } from "../ports/store.ts";
import type { Terminal } from "../ports/terminals.ts";
import type { createBotCreation } from "./bots.ts";
import { type BotState, isSameTerminal } from "./rules.ts";
import type { Sessions } from "./sessions.ts";

const lookInterval = 5000;

export type LiveTeamOptions = {
  readonly store: Pick<Store, "projects" | "bots" | "createProject" | "renameBot" | "describeBot">;
  readonly sessionStore: Pick<SessionStore, "bots" | "bot">;
  readonly sessions: Sessions;
  readonly create: ReturnType<typeof createBotCreation>;
  readonly terminals: () => readonly Terminal[];
  readonly after: (milliseconds: number, run: () => void) => () => void;
};

export type LiveBot = Pick<Bot, "id" | "project" | "name" | "agent" | "folder" | "description"> & { readonly state: BotState; readonly address: string | null };

export type LiveTeam = Pick<Sessions, "turnOn" | "turnOff" | "remove"> & {
  readonly projects: () => readonly Project[];
  readonly bots: () => readonly LiveBot[];
  readonly leftOver: () => readonly string[];
  readonly createProject: Store["createProject"];
  readonly create: LiveTeamOptions["create"];
  readonly rename: Store["renameBot"];
  readonly describe: Store["describeBot"];
  readonly closeLeftOver: (address: string) => Promise<"closed" | "notLeftOver">;
  readonly start: () => void;
  readonly stop: () => void;
};

export function createLiveTeam({ store, sessionStore, sessions, create, terminals, after }: LiveTeamOptions): LiveTeam {
  const looking = new Set<number>();
  let cancel: (() => void) | null = null;

  function terminalOf(id: number): Terminal | null {
    const session = sessionStore.bot(id)?.session?.terminal;
    return (session && terminals().find((terminal) => isSameTerminal(terminal, session))) ?? null;
  }

  function look(id: number): void {
    if (looking.has(id) || !sessions.needsLook(id, terminalOf(id))) return;
    looking.add(id);
    void sessions.look(id).catch(() => undefined).then(() => looking.delete(id));
  }

  function lookAtAll(): void {
    sessionStore.bots().forEach(look);
    cancel = after(lookInterval, lookAtAll);
  }

  function viewOf({ id, project, name, agent, folder, description }: Bot): readonly LiveBot[] {
    const terminal = terminalOf(id);
    const state = sessions.stateOf(id, terminal);
    return state ? [{ id, project, name, agent, folder, description, state, address: terminal && formatAddress(terminal.session.address) }] : [];
  }

  return {
    projects: store.projects,
    bots: () => store.projects().flatMap(({ id }) => store.bots(id)).flatMap(viewOf),
    leftOver: () => terminals().filter(sessions.isLeftOver).map(({ session }) => formatAddress(session.address)),
    createProject: store.createProject,
    create,
    rename: store.renameBot,
    describe: store.describeBot,
    turnOn: sessions.turnOn,
    turnOff: sessions.turnOff,
    remove: sessions.remove,
    closeLeftOver: async (text) => {
      const address = parseAddress(text);
      return address ? sessions.closeLeftOver(address) : "notLeftOver";
    },
    start: lookAtAll,
    stop: () => cancel?.(),
  };
}
