import { formatAddress, parseAddress } from "../ports/address.ts";
import type { SessionStore } from "../ports/sessions.ts";
import type { Bot, Project, Store } from "../ports/store.ts";
import type { Terminal } from "../ports/terminals.ts";
import type { createBotCreation } from "./bots.ts";
import type { BackgroundFollower, BackgroundView } from "./background.ts";
import { type BotState, isSameTerminal } from "./rules.ts";
import type { ModelChanges, ModelView } from "./model-changes.ts";
import type { Sessions } from "./sessions.ts";

const lookInterval = 5000;

export type LiveTeamOptions = {
  readonly store: Pick<Store, "projects" | "bots" | "createProject" | "renameBot" | "describeBot">;
  readonly sessionStore: Pick<SessionStore, "bots" | "bot">;
  readonly sessions: Sessions;
  readonly background: Pick<BackgroundFollower, "viewOf">;
  readonly models: ModelChanges;
  readonly create: ReturnType<typeof createBotCreation>;
  readonly terminals: () => readonly Terminal[];
  readonly onChange: () => void;
  readonly onBot?: (id: number) => void;
  readonly after: (milliseconds: number, run: () => void) => () => void;
};

export type LiveBot = Pick<Bot, "id" | "project" | "name" | "agent" | "folder" | "description"> & { readonly state: BotState; readonly address: string | null; readonly background: BackgroundView; readonly model: ModelView; readonly oldTerminal: (LeftOver & { readonly restoredAtMilliseconds: number }) | null };

export type LeftOver = { readonly address: string; readonly createdAtMilliseconds: number };

export type LiveTeam = Pick<ModelChanges, "turnOn" | "turnOff" | "remove"> & {
  readonly projects: () => readonly Project[];
  readonly bots: () => readonly LiveBot[];
  readonly leftOver: () => readonly LeftOver[];
  readonly createProject: Store["createProject"];
  readonly create: LiveTeamOptions["create"];
  readonly rename: Store["renameBot"];
  readonly describe: Store["describeBot"];
  readonly closeLeftOver: (terminal: LeftOver) => Promise<"closed" | "notLeftOver">;
  readonly closeOldTerminal: (bot: number, terminal: LeftOver) => Promise<"closed" | "notOldTerminal" | "notFound">;
  readonly start: () => void;
  readonly stop: () => void;
};

export function createLiveTeam({ store, sessionStore, sessions, background, models, create, terminals, onChange, onBot, after }: LiveTeamOptions): LiveTeam {
  const looking = new Set<number>();
  let cancel: (() => void) | null = null;

  function terminalOf(id: number): Terminal | null {
    const session = sessionStore.bot(id)?.session?.terminal;
    return (session && terminals().find((terminal) => isSameTerminal(terminal, session))) ?? null;
  }

  function botsToLookAt(): readonly number[] {
    try {
      return sessionStore.bots().filter((id) => !looking.has(id) && sessions.needsLook(id, terminalOf(id)));
    } catch {
      return [];
    }
  }

  function look(id: number): void {
    looking.add(id);
    void sessions.look(id).catch(() => undefined).then(() => {
      looking.delete(id);
      onBot?.(id);
      onChange();
    });
  }

  function lookAtAll(): void {
    cancel = after(lookInterval, lookAtAll);
    botsToLookAt().forEach(look);
    onChange();
  }

  const telling = <Given extends readonly unknown[], Value>(action: (...given: Given) => Value) => (...given: Given): Value => {
    const result = action(...given);
    onChange();
    return result;
  };

  const tellingLater = <Given extends readonly unknown[], Value>(action: (...given: Given) => Promise<Value>) => (...given: Given): Promise<Value> => action(...given).finally(onChange);

  const changingBot = <Value>(action: (id: number) => Promise<Value>) => tellingLater((id: number) => action(id).finally(() => onBot?.(id)));

  function oldTerminalOf(id: number): LiveBot["oldTerminal"] {
    const old = sessions.oldTerminalOf(id, terminals());
    return old && { address: formatAddress(old.terminal.session.address), createdAtMilliseconds: old.terminal.session.createdAtMilliseconds, restoredAtMilliseconds: old.restoredAtMilliseconds };
  }

  function viewOf({ id, project, name, agent, folder, description }: Bot): readonly LiveBot[] {
    const terminal = terminalOf(id);
    const state = sessions.stateOf(id, terminal);
    const model = models.viewOf(id);
    return state && model ? [{ id, project, name, agent, folder, description, state, address: terminal && formatAddress(terminal.session.address), background: background.viewOf(id, sessionStore.bot(id)?.session?.id ?? null), model, oldTerminal: oldTerminalOf(id) }] : [];
  }

  return {
    projects: store.projects,
    bots: () => store.projects().flatMap(({ id }) => store.bots(id)).flatMap(viewOf),
    leftOver: () => terminals().filter(sessions.isLeftOver).map(({ session: { address, createdAtMilliseconds } }) => ({ address: formatAddress(address), createdAtMilliseconds })),
    createProject: telling(store.createProject),
    create: tellingLater(create),
    rename: telling(store.renameBot),
    describe: telling(store.describeBot),
    turnOn: changingBot(models.turnOn),
    turnOff: changingBot(models.turnOff),
    remove: changingBot(models.remove),
    closeLeftOver: tellingLater(async ({ address: text, createdAtMilliseconds }) => {
      const address = parseAddress(text);
      return address ? sessions.closeLeftOver({ address, createdAtMilliseconds }) : "notLeftOver";
    }),
    closeOldTerminal: (id, { address: text, createdAtMilliseconds }) => {
      const address = parseAddress(text);
      return address ? changingBot((bot) => sessions.closeOldTerminal(bot, { address, createdAtMilliseconds }))(id) : Promise.resolve("notOldTerminal");
    },
    start: lookAtAll,
    stop: () => cancel?.(),
  };
}
