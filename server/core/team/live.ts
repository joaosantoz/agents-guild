import type { ArchiveRefusal, ArchiveStore } from "../ports/archives.ts";
import type { OwnReminder, OwnReminderStore } from "../ports/own-reminders.ts";
import { formatAddress, parseAddress } from "../ports/address.ts";
import type { SessionStore } from "../ports/sessions.ts";
import type { CategoryStore } from "../ports/categories.ts";
import type { Bot, Project, Store } from "../ports/store.ts";
import type { CategoriesChangedAsBot, ChangeCategoriesAsBot, ChooseLookAsBot, DescribeAsBot, DescribedAsBot, DescriptionChange, LookChange, LookChosenAsBot, OpenCategoryChange, Undone } from "../ports/team-changes.ts";
import type { Terminal } from "../ports/terminals.ts";
import type { createBotCreation } from "./bots.ts";
import type { BackgroundFollower, BackgroundView } from "./background.ts";
import { turnOfBot, type TurnView } from "./bot-turn.ts";
import { type CommandView, commandViewOf } from "./command-text.ts";
import { type BotState, isSameTerminal } from "./rules.ts";
import type { ImageRules, ImagesView } from "./images-text.ts";
import type { ModelChanges, ModelView } from "./model-changes.ts";
import type { Permissions, PermissionsView } from "./permissions.ts";
import type { ChooseLeadAsBot, LeadChange, LeadChosenAsBot } from "../ports/leads.ts";
import type { Questions, QuestionsView } from "./questions.ts";
import type { SaidByBots, SaidView } from "./said.ts";
import type { TurnStops } from "./turn-stops.ts";
import type { Sessions } from "./sessions.ts";

const lookInterval = 5000;

export type LiveTeamOptions = {
  readonly store: Pick<Store, keyof ArchiveStore | keyof CategoryStore | "projects" | "bots" | "createProject" | "setSendsDuringWork" | "renameBot" | "describeBot" | "describeAsBot" | "changeCategoriesAsBot" | "categoryChanges" | "descriptionChanges" | "undoChange" | "pinBot" | "unpinBot" | "chooseLook" | "chooseLookAsBot" | "lookChanges" | "chooseLead" | "chooseLeadAsBot" | "leadChanges">;
  readonly sessionStore: Pick<SessionStore, "bots" | "bot" | "keepOff" | "ordersOf">;
  readonly sessions: Sessions;
  // The whole path of the command "guild".
  readonly command: string;
  readonly background: Pick<BackgroundFollower, "viewOf" | "stepOf">;
  readonly said: Pick<SaidByBots, "viewOf" | "see">;
  readonly models: ModelChanges;
  readonly permissions: Pick<Permissions, "viewOf">;
  readonly questions: Pick<Questions, "viewOf">;
  readonly images: Pick<ImageRules, "viewOf">;
  // Null for an agent that takes no message during its turn.
  readonly duringWorkOf?: (bot: number, agent: string) => DuringWork | null;
  readonly turnStops?: TurnStops;
  readonly reminders?: Pick<OwnReminderStore, "waiting">;
  readonly create: ReturnType<typeof createBotCreation>;
  readonly terminals: () => readonly Terminal[];
  readonly onChange: () => void;
  readonly onBot?: (id: number) => void;
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
};

export type NotArchived = ArchiveRefusal["kind"];

// `isClosed` says that one message sent this way is in doubt, so the next ones wait until the bot is turned on again.
export type DuringWork = { readonly isClosed: boolean };

export type LiveBot = Pick<Bot, "id" | "project" | "name" | "agent" | "folder" | "description" | "descriptionVersion" | "look" | "lead"> & SaidView & { readonly leadChange: Omit<LeadChange, "bot"> | null; readonly pinnedAtMilliseconds?: number; readonly archivedAtMilliseconds?: number; readonly duringWork?: DuringWork; readonly reminders?: readonly OwnReminder[]; readonly descriptionChange: Omit<DescriptionChange, "bot"> | null; readonly lookChange: Omit<LookChange, "bot"> | null; readonly turn: TurnView; readonly state: BotState; readonly address: string | null; readonly canChooseConversation: boolean; readonly permissions: PermissionsView; readonly questions: QuestionsView; readonly background: BackgroundView; readonly model: ModelView; readonly images: ImagesView; readonly files: ImagesView; readonly command: CommandView | null; readonly oldTerminal: (LeftOver & { readonly restoredAtMilliseconds: number }) | null };

export type LeftOver = { readonly address: string; readonly createdAtMilliseconds: number };

export type LiveTeam = Pick<ModelChanges, "turnOn" | "turnOff" | "startAsBot" | "stopAsBot" | "remove"> & Pick<SessionStore, "keepOff" | "ordersOf"> & CategoryStore & {
  readonly waitingOf: ArchiveStore["waitingOfBot"];
  // Only the user, on the page.
  readonly archive: (bot: number) => Promise<ReturnType<ArchiveStore["archiveBot"]>>;
  readonly bringBack: (bot: number) => Promise<ReturnType<ArchiveStore["bringBackBot"]>>;
  readonly offerConversations: Sessions["offerConversations"];
  readonly projects: () => readonly Project[];
  readonly bots: () => readonly LiveBot[];
  readonly leftOver: () => readonly LeftOver[];
  readonly createProject: Store["createProject"];
  readonly setSendsDuringWork: Store["setSendsDuringWork"];
  readonly create: LiveTeamOptions["create"];
  readonly rename: Store["renameBot"];
  readonly describe: (bot: number, description: string, version: number | null) => ReturnType<Store["describeBot"]>;
  readonly describeAsBot: (request: DescribeAsBot) => DescribedAsBot;
  readonly changeCategoriesAsBot: (request: ChangeCategoriesAsBot) => CategoriesChangedAsBot;
  readonly categoryChanges: () => readonly OpenCategoryChange[];
  readonly undoChange: (change: number, version: number) => Undone;
  readonly pin: (bot: number) => ReturnType<Store["pinBot"]>;
  readonly unpin: Store["unpinBot"];
  readonly chooseLook: Store["chooseLook"];
  readonly chooseLookAsBot: (request: ChooseLookAsBot) => LookChosenAsBot;
  readonly chooseLead: Store["chooseLead"];
  readonly chooseLeadAsBot: (request: ChooseLeadAsBot) => LeadChosenAsBot;
  readonly see: (bot: number, answerAtMilliseconds: number) => "seen" | "notFound";
  readonly closeLeftOver: (terminal: LeftOver) => Promise<"closed" | "notLeftOver">;
  readonly closeOldTerminal: (bot: number, terminal: LeftOver) => Promise<"closed" | "notOldTerminal" | "notFound">;
  readonly stopTurn: TurnStops["stop"];
  readonly start: () => void;
  readonly stop: () => void;
};

export function createLiveTeam({ store, sessionStore, sessions, command, background, said, models, permissions, questions, images, duringWorkOf, turnStops, reminders, create, terminals, onChange, onBot, now, after }: LiveTeamOptions): LiveTeam {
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

  // A bot that was renamed has its name of now, and a removed one, the last that it had.
  function saidBy(id: number, names: ReadonlyMap<number, string>): SaidView {
    const { lastMessage, unseenAnswer } = said.viewOf(id);
    const author = lastMessage?.author;
    return { lastMessage: lastMessage && author?.kind === "bot" ? { ...lastMessage, author: { ...author, name: names.get(author.bot) ?? author.name } } : lastMessage, unseenAnswer };
  }

  function viewOf({ id, project, name, agent, folder, description, descriptionVersion, look: savedLook, lead, pinnedAtMilliseconds, archivedAtMilliseconds }: Bot, names: ReadonlyMap<number, string>, changes: ReadonlyMap<number, LiveBot["descriptionChange"]>, looks: ReadonlyMap<number, LiveBot["lookChange"]>, leads: ReadonlyMap<number, LiveBot["leadChange"]>, waiting: ReadonlyMap<number, readonly OwnReminder[]>): readonly LiveBot[] {
    const terminal = terminalOf(id);
    const state = sessions.stateOf(id, terminal);
    const model = models.viewOf(id);
    const own = waiting.get(id);
    const open = sessionStore.bot(id)?.session;
    const session = open?.id ?? null;
    const duringWork = duringWorkOf?.(id, agent) ?? null;
    return state && model ? [{ id, project, name, agent, folder, description, descriptionVersion, descriptionChange: changes.get(id) ?? null, lookChange: looks.get(id) ?? null, look: savedLook, lead, leadChange: leads.get(id) ?? null, ...(pinnedAtMilliseconds !== null && { pinnedAtMilliseconds }), ...(archivedAtMilliseconds !== null && { archivedAtMilliseconds }), state, address: terminal && formatAddress(terminal.session.address), canChooseConversation: sessions.canChoose(id), background: background.viewOf(id, session), ...(own && { reminders: own }), ...(duringWork && { duringWork }), turn: turnOfBot(session !== null, terminal, background.stepOf(id, session), turnStops?.offeredTo(id)), ...saidBy(id, names), model, permissions: permissions.viewOf(id, session, agent, terminal), questions: questions.viewOf(id, session, agent, terminal), ...images.viewOf(agent, open ?? null), command: commandViewOf(open?.command ?? null, name, command), oldTerminal: oldTerminalOf(id) }] : [];
  }

  return {
    offerConversations: sessions.offerConversations,
    projects: store.projects,
    bots: () => {
      const bots = store.projects().flatMap(({ id }) => store.bots(id));
      const names = new Map(bots.map(({ id, name }) => [id, name]));
      const changes = new Map(store.descriptionChanges().map(({ bot, ...change }) => [bot, change]));
      const looks = new Map(store.lookChanges().map(({ bot, ...change }) => [bot, change]));
      const waiting = reminders?.waiting() ?? new Map();
      const leads = new Map(store.leadChanges().map(({ bot, ...change }) => [bot, change]));
      return bots.flatMap((bot) => viewOf(bot, names, changes, looks, leads, waiting));
    },
    leftOver: () => terminals().filter(sessions.isLeftOver).map(({ session: { address, createdAtMilliseconds } }) => ({ address: formatAddress(address), createdAtMilliseconds })),
    createProject: telling(store.createProject),
    setSendsDuringWork: telling((project: number, isOn: boolean) => {
      const result = store.setSendsDuringWork(project, isOn);
      if (isOn && result === "changed") store.bots(project).forEach(({ id }) => onBot?.(id));
      return result;
    }),
    create: tellingLater(create),
    rename: telling(store.renameBot),
    describe: telling((bot, description, version) => store.describeBot(bot, description, version, now())),
    describeAsBot: telling((request: DescribeAsBot) => store.describeAsBot(request, now())),
    changeCategoriesAsBot: telling((request: ChangeCategoriesAsBot) => store.changeCategoriesAsBot(request, now())),
    categoryChanges: store.categoryChanges,
    undoChange: telling((change: number, version: number) => store.undoChange(change, version, now())),
    pin: telling((bot: number) => store.pinBot(bot, now())),
    unpin: telling(store.unpinBot),
    chooseLook: telling(store.chooseLook),
    chooseLookAsBot: telling((request: ChooseLookAsBot) => store.chooseLookAsBot(request, now())),
    chooseLead: telling(store.chooseLead),
    chooseLeadAsBot: telling((request: ChooseLeadAsBot) => store.chooseLeadAsBot(request, now())),
    categories: store.categories,
    createCategory: telling(store.createCategory),
    renameCategory: telling(store.renameCategory),
    orderCategories: telling(store.orderCategories),
    removeCategory: telling(store.removeCategory),
    chooseCategory: telling(store.chooseCategory),
    see: telling((id: number, answerAtMilliseconds: number) => {
      if (!sessionStore.bot(id)) return "notFound";
      said.see(id, answerAtMilliseconds);
      return "seen";
    }),
    turnOn: (id, choice) => changingBot((bot) => models.turnOn(bot, choice))(id),
    turnOff: changingBot(models.turnOff),
    startAsBot: (start) => changingBot(() => models.startAsBot(start))(start.bot),
    stopAsBot: (stop) => changingBot(() => models.stopAsBot(stop))(stop.bot),
    waitingOf: store.waitingOfBot,
    archive: changingBot(async (bot) => store.archiveBot(bot, now())),
    bringBack: changingBot(async (bot) => store.bringBackBot(bot, now())),
    keepOff: telling(sessionStore.keepOff),
    ordersOf: sessionStore.ordersOf,
    remove: changingBot(models.remove),
    closeLeftOver: tellingLater(async ({ address: text, createdAtMilliseconds }) => {
      const address = parseAddress(text);
      return address ? sessions.closeLeftOver({ address, createdAtMilliseconds }) : "notLeftOver";
    }),
    closeOldTerminal: (id, { address: text, createdAtMilliseconds }) => {
      const address = parseAddress(text);
      return address ? changingBot((bot) => sessions.closeOldTerminal(bot, { address, createdAtMilliseconds }))(id) : Promise.resolve("notOldTerminal");
    },
    stopTurn: tellingLater(async (id: number, turn: string) => turnStops?.stop(id, turn) ?? "notOffered"),
    start: lookAtAll,
    stop: () => cancel?.(),
  };
}
