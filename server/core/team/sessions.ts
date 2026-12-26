import { formatAddress } from "../ports/address.ts";
import type { BotStart, BotStartRefusal, BotStop, BotStopRefusal } from "../ports/bot-orders.ts";
import type { Agent, TeamAgent } from "../ports/agent.ts";
import type { Background } from "../ports/background.ts";
import type { Conversations, Found } from "../ports/conversations.ts";
import type { Folders } from "../ports/folders.ts";
import { isUnreachable } from "../ports/folders.ts";
import type { Models, ModelStore } from "../ports/models.ts";
import type { OldConversations } from "../ports/old-conversations.ts";
import type { OldTeam } from "../ports/restores.ts";
import type { BotSession, SessionBot, SessionStore, ToldCommand } from "../ports/sessions.ts";
import type { Store } from "../ports/store.ts";
import { type Session, type Terminal, TerminalsError, type Terminals } from "../ports/terminals.ts";
import type { BackgroundFollower } from "./background.ts";
import { labels } from "../agents/view.ts";
import { commandTextOf, hasCommand } from "./command-text.ts";
import { type Choice, type ChoiceRefusal, createChoices, type Offered } from "./old-conversations.ts";
import { instructionsFile, unreadAtStart } from "./instructions-file.ts";
import { agentIn, type BotState, botStateOf, countedMilliseconds, foldersOf, hasLabelsOf, isHere, isSameTerminal, labelsOf, mostOpenings, type Obstacle, type OldTerminal, oldTerminalOf, type Problem, terminalName, wasClosedOnPurpose } from "./rules.ts";

const longestDoubt = 10_000;
const longestSend = 10_000;

export type TeamProgram = { readonly agent: TeamAgent; readonly conversations: Conversations; readonly oldConversations?: OldConversations; readonly background?: Background; readonly models?: Models };

export type SessionsOptions = {
  readonly team: string;
  readonly oldTeams?: readonly OldTeam[];
  readonly store: Pick<Store, "removeBot">;
  readonly sessions: SessionStore;
  readonly models?: Pick<ModelStore, "state" | "sessionClosed" | "askedToClose" | "usedBefore" | "toPutBack" | "end">;
  readonly terminals: Pick<Terminals, "list" | "read" | "open" | "close">;
  readonly folders: Pick<Folders, "realPath" | "digestOf" | "textOf">;
  // The whole path of the command "guild".
  readonly command?: string;
  // The folder with the images of a bot, or null when its path can't be in a rule.
  readonly imagesOf?: (bot: number) => string | null;
  readonly agents: readonly Agent[];
  readonly programs: ReadonlyMap<string, TeamProgram>;
  readonly background?: Pick<BackgroundFollower, "prepare">;
  readonly now: () => number;
  readonly newConversation: () => string;
};

export type TurnedOn = { readonly kind: "turnedOn" | "alreadyOn" | "notFound" | "beingRemoved" | "botArchived" | "stillClosing" | "agentNotConfigured" } | Obstacle | ChoiceRefusal;

// "isClosed" is false when the bot is off and its terminal is still open: the app goes on closing it.
export type StoppedAsBot = { readonly kind: "stopped"; readonly isClosed: boolean } | BotStopRefusal;

export type StartedAsBot = TurnedOn | BotStartRefusal;

type NotOpened = Obstacle | { readonly kind: "conversationNotChosen" };

// Saves the session, or says why not in the transaction that would save it.
type Begin<Refused> = (bot: number, ...saved: BeginSaved) => number | Refused;
type BeginSaved = Parameters<SessionStore["beginUnused"]> extends readonly [number, ...infer Saved] ? Saved : never;

// "isChoice": the user chose now, also a new conversation.
type Opening = { readonly conversation: string | null; readonly isChosen: boolean; readonly isChoice?: boolean };

export type Sessions = {
  readonly turnOn: (bot: number, choice?: Choice) => Promise<TurnedOn>;
  readonly offerConversations: (bot: number) => Promise<Offered>;
  readonly canChoose: (bot: number) => boolean;
  readonly refusalOf: (bot: number, choice?: Choice) => Promise<ChoiceRefusal | null>;
  readonly turnOff: (bot: number) => Promise<"turnedOff" | "notFound" | "beingRemoved">;
  readonly startObstacle: (start: BotStart) => Promise<StartedAsBot | null>;
  readonly startAsBot: (start: BotStart) => Promise<StartedAsBot>;
  readonly stopAsBot: (stop: BotStop, isChanging: () => boolean) => Promise<StoppedAsBot>;
  // Fails when nobody can know if an old terminal is open, and then nothing is written.
  readonly remove: (bot: number) => Promise<Removal>;
  readonly look: (bot: number) => Promise<void>;
  readonly closeOfChange: (bot: number, session: number) => Promise<void>;
  readonly turnOffAtLimit: (bot: number) => Promise<void>;
  readonly needsLook: (bot: number, terminal: Terminal | null) => boolean;
  readonly stateOf: (bot: number, terminal: Terminal | null) => BotState | null;
  readonly followConversation: (bot: number, mark: string, sinceMilliseconds: number, isWanted?: () => boolean) => Promise<Found | null>;
  // The step runs in the turn of the bot, after what its terminal says is saved.
  readonly whenSettled: <Value>(bot: number, step: () => Promise<Value>) => Promise<Value>;
  readonly isLeftOver: (terminal: Terminal) => boolean;
  readonly closeLeftOver: (session: Session) => Promise<"closed" | "notLeftOver">;
  readonly oldTerminalOf: (bot: number, terminals: readonly Terminal[]) => OldTerminal | null;
  readonly closeOldTerminal: (bot: number, session: Session) => Promise<"closed" | "notOldTerminal" | "notFound">;
};

// A terminal that hc doesn't know anymore may have been closed by somebody, so it isn't a crash.
const wasLost = (terminal: Terminal | null): boolean => terminal?.end?.reason === "serverDied" || terminal?.end?.reason === "serverStopped";

export type OldTerminalOpen = { readonly kind: "oldTerminal"; readonly address: string };
export type Removal = "removed" | "removing" | "notFound" | OldTerminalOpen;

export function createSessions({ team, oldTeams = [], store, sessions, models, terminals, folders, command, imagesOf, agents, programs, background, now, newConversation }: SessionsOptions): Sessions {
  const startedAtMilliseconds = now();
  const doubts = new Map<number, number>();
  const problems = new Map<number, Problem>();
  const lastSteps = new Map<number, Promise<unknown>>();

  const choices = createChoices({
    sessions,
    filesOf: (agent) => programs.get(agent)?.oldConversations,
    exists: async ({ agent, folder }, conversation) => (await programs.get(agent)?.conversations.exists(folder, conversation, true)) ?? false,
  });

  function inTurn<Value>(bot: number, step: () => Promise<Value>): Promise<Value> {
    const result = (lastSteps.get(bot) ?? Promise.resolve()).then(step);
    const settled = result.then(() => undefined, () => undefined);
    lastSteps.set(bot, settled);
    void settled.then(() => lastSteps.get(bot) === settled && lastSteps.delete(bot));
    return result;
  }

  function oldTerminalIn(bot: SessionBot, listed: readonly Terminal[]): OldTerminalOpen | null {
    const old = oldTerminalOf(bot, listed, agents, oldTeams);
    return old && { kind: "oldTerminal", address: formatAddress(old.terminal.session.address) };
  }

  // Only a team that came back from a copy has old terminals, so the others never wait for the list.
  const oldTerminalOpen = async (bot: SessionBot): Promise<OldTerminalOpen | null> => (oldTeams.length ? oldTerminalIn(bot, await terminals.list()) : null);

  async function obstacleOf(bot: SessionBot): Promise<Obstacle | null> {
    const { id, folder } = bot;
    const realFolder = await folders.realPath(folder).catch((error: unknown) => {
      if (isUnreachable(error)) return null;
      throw error;
    });
    if (realFolder !== folder) return { kind: "folderMissing" };
    const live = (await terminals.list()).filter(isHere);
    const sameName = live.find(({ name }) => name === terminalName(team, id));
    if (sameName) return { kind: "nameInUse", address: formatAddress(sameName.session.address) };
    const old = oldTerminalIn(bot, live);
    if (old) return old;
    const places = [...new Set(live.flatMap(foldersOf))];
    const realPaths = new Map(await Promise.all(places.map(async (place) => [place, (await folders.realPath(place).catch(() => null)) ?? place] as const)));
    const other = agentIn(folder, live, agents, realPaths);
    return other && { kind: "agentInFolder", address: formatAddress(other.session.address) };
  }

  // A conversation that the user chose is never replaced by a new one that nobody asked for.
  async function openingOf({ id, folder }: SessionBot, { conversations }: TeamProgram): Promise<Opening | Obstacle> {
    const last = sessions.lastConversation(id);
    if (last === null) return { conversation: null, isChosen: false };
    const isChosen = sessions.isChosen(id, last);
    if (await conversations.exists(folder, last, true)) return { conversation: last, isChosen };
    return isChosen ? { kind: "conversationMissing" } : { conversation: null, isChosen: false };
  }

  const beginAny: Begin<never> = sessions.begin;
  // No message began to go to the bot, and none may before this opening.
  const beginFirst: Begin<{ readonly kind: "conversationNotOffered" }> = (...first) => sessions.beginUnused(...first) ?? { kind: "conversationNotOffered" };

  async function open<Refused = never>(bot: SessionBot, program: TeamProgram, begin: Begin<Refused>, chosen?: Opening): Promise<NotOpened | Refused | null> {
    const opening = await openingFor(bot, program, chosen);
    if ("kind" in opening) return opening;
    const changed = await withModelInConversation(bot, program, opening.conversation);
    // The step can take 45 seconds, and somebody can open another agent in the folder meanwhile.
    const obstacle = changed && (await obstacleOf(changed));
    return obstacle ?? openTerminal(changed ?? bot, program.agent, begin, opening);
  }

  // The last session ended and the next one didn't begin, so no terminal has the conversation. After a restart of the server the step is the same, and this runs again. Null says that nothing had to change.
  async function withModelInConversation(bot: SessionBot, { models: known }: TeamProgram, conversation: string | null): Promise<SessionBot | null> {
    const change = changeOf(bot.id);
    if (!models || !known?.changeIn || conversation === null) return null;
    if (change?.kind !== "opening" || change.opens !== null) {
      const before = models.toPutBack(bot.id);
      if (!before) return null;
      await known.changeIn(bot.folder, conversation, before).catch(() => null);
      return bot;
    }
    const changed = await known.changeIn(bot.folder, conversation, change.to).catch(() => ({ kind: "failed", reason: "agentError", words: null }) as const);
    if (changed.kind === "changed") {
      if (changed.from) models.usedBefore(change.id, changed.from);
      return bot;
    }
    models.end(change.id, changed, now());
    return sessions.bot(bot.id) ?? bot;
  }

  async function openingFor(bot: SessionBot, program: TeamProgram, chosen?: Opening): Promise<Opening | NotOpened> {
    const obstacle = await obstacleOf(bot);
    if (obstacle) return obstacle;
    // The only place that opens a terminal, so no way passes beside this.
    const isChoiceNeeded = chosen ? false : await choices.isNeeded(bot).catch(() => null);
    if (isChoiceNeeded !== false) return { kind: isChoiceNeeded ? "conversationNotChosen" : "conversationUnreadable" };
    return chosen ?? openingOf(bot, program).catch((): Obstacle => ({ kind: "conversationUnreadable" }));
  }

  async function commandFor({ name, folder }: SessionBot, { takesText }: TeamAgent): Promise<ToldCommand | null> {
    if (command === undefined) return null;
    if (hasCommand(await folders.textOf(folder, instructionsFile), command)) return { kind: "inInstructions" };
    return takesText ? { kind: "given", text: commandTextOf(name, command) } : { kind: "ownOption" };
  }

  async function openTerminal<Refused>(bot: SessionBot, agent: TeamAgent, begin: Begin<Refused>, { conversation: resumed, isChosen, isChoice = false }: Opening): Promise<NotOpened | Refused | null> {
    const conversation = resumed ?? newConversation();
    const [digest, told] = await Promise.all([folders.digestOf(bot.folder, instructionsFile), commandFor(bot, agent)]);
    const text = told?.kind === "given" ? told.text : null;
    const images = agent.readsImages ? (imagesOf?.(bot.id) ?? null) : null;
    const followWork = await background?.prepare(bot, conversation);
    // The last look, because Claude Code lets two programs write in the same conversation, and one of them loses its part.
    const holder = isChosen && (isChoice || !sessions.wasReady(bot.id, conversation)) ? await choices.holderOf(bot, conversation) : null;
    if (holder) return { kind: "conversationOpen", ...holder };
    const session = begin(bot.id, conversation, now(), digest ?? unreadAtStart, isChosen, { command: told, isNew: resumed === null, readsImages: images !== null });
    if (typeof session !== "number") return session;
    followWork?.(session);
    const opening = await terminals.open({
      machine: null,
      name: terminalName(team, bot.id),
      directory: bot.folder,
      labels: labelsOf(team, session),
      command: resumed === null ? agent.beginCommand(conversation, bot.choice, text, images) : agent.resumeCommand(resumed, bot.choice, text, images),
    }).catch((error: unknown) => (error instanceof TerminalsError && error.nothingHappened ? "nothingOpened" : "unconfirmed"));
    if (opening === "nothingOpened") {
      sessions.end(session, now(), null);
      problems.set(bot.id, { kind: "notOpened" });
      return null;
    }
    const terminal = opening === "unconfirmed" ? null : await terminals.read(opening).catch(() => null);
    if (terminal && hasLabelsOf(terminal, team, session)) {
      sessions.locate(session, terminal.session);
      return null;
    }
    doubts.set(session, now());
    return null;
  }

  async function findTerminal(bot: number, session: BotSession): Promise<Terminal | "waiting" | null> {
    if (session.terminal) {
      const terminal = await terminals.read(session.terminal.address);
      return isSameTerminal(terminal, session.terminal) ? terminal : null;
    }
    const found = (await terminals.list()).find((terminal) => hasLabelsOf(terminal, team, session.id) && terminal.name === terminalName(team, bot));
    if (!found) return now() - (doubts.get(session.id) ?? startedAtMilliseconds) < longestDoubt ? "waiting" : null;
    sessions.locate(session.id, found.session);
    return found;
  }

  const changeOf = (bot: number) => models?.state(bot)?.open ?? null;

  // The user chooses again when the program ends before the chosen conversation was ready. Opening it alone once more would end the same way.
  function reasonOfEnd(bot: number, { isChosen, conversation }: BotSession, terminal: Terminal | null): "terminal closed" | "conversation not opened" | null {
    if (wasClosedOnPurpose(terminal?.end ?? null)) return "terminal closed";
    return isChosen && terminal?.end?.reason === "exited" && !sessions.wasReady(bot, conversation ?? undefined) ? "conversation not opened" : null;
  }

  // The end of a session that a change of model closed, or had opened, is never the user turning the bot off.
  function saveEnd({ id, isOn }: SessionBot, session: BotSession, terminal: Terminal | null): void {
    const change = changeOf(id);
    if (change?.kind === "closing" && change.closes === session.id) return void models?.sessionClosed(change.id, now());
    const isOfChange = change?.kind === "opening" && change.opens === session.id;
    // hc can close the terminal long after the server asked for it, when the change is already over.
    const isKilledByChange = terminal?.end?.reason === "killed" && models?.askedToClose(session.id) === true;
    const isClosedAtLimit = sessions.closedAtLimit(id)?.session === session.id;
    const isOnItsOwn = isOn && !isOfChange && !isKilledByChange && !isClosedAtLimit;
    sessions.end(session.id, now(), isOnItsOwn ? reasonOfEnd(id, session, terminal) : null, isOnItsOwn && wasLost(terminal));
    if (isOfChange) models?.end(change.id, { kind: "failed", reason: "notOpened", words: null }, now());
  }

  function endSession(bot: SessionBot, session: BotSession, terminal: Terminal | null): "ended" {
    const { id } = bot;
    saveEnd(bot, session, terminal);
    doubts.delete(session.id);
    problems.delete(id);
    return "ended";
  }

  async function close(bot: SessionBot, session: BotSession, terminal: Terminal): Promise<"open" | "ended"> {
    if (!hasLabelsOf(terminal, team, session.id)) {
      problems.set(bot.id, { kind: "notOurTerminal" });
      return "open";
    }
    await terminals.close(terminal.session.address);
    const after = await terminals.read(terminal.session.address);
    return isSameTerminal(after, terminal.session) && after.isLive ? "open" : endSession(bot, session, null);
  }

  function waitsForSend({ id, removingSinceMilliseconds }: SessionBot): boolean {
    if (removingSinceMilliseconds === null || !sessions.isSending(id)) return false;
    if (now() - removingSinceMilliseconds < longestSend) return true;
    sessions.doubtSending(id, now());
    return false;
  }

  const isFirstReady = (bot: SessionBot, session: BotSession | null, terminal: Terminal | null) => session !== null && !session.wasReady && botStateOf(bot, terminal, null, now()).kind === "ready";

  async function followSession(bot: SessionBot, session: BotSession): Promise<"open" | "ended"> {
    const terminal = await findTerminal(bot.id, session);
    if (terminal === "waiting") return "open";
    if (!terminal?.isLive) return endSession(bot, session, terminal);
    if (!bot.isOn) return close(bot, session, terminal);
    problems.delete(bot.id);
    if (isFirstReady(bot, session, terminal)) sessions.saveReady(session.id);
    return "open";
  }

  // The server can stop after it saved the end of the session that a change had opened, and before the end of the change.
  function withoutFailedChange(bot: SessionBot): SessionBot {
    const change = changeOf(bot.id);
    if (change?.kind !== "opening" || change.opens === null) return bot;
    models?.end(change.id, { kind: "failed", reason: "notOpened", words: null }, now());
    return sessions.bot(bot.id) ?? bot;
  }

  async function reopen(closed: SessionBot): Promise<void> {
    const bot = withoutFailedChange(closed);
    const closedAtLimit = sessions.closedAtLimit(bot.id);
    // After a question about a limit, the bot opens once. Its turn goes on waiting while it is off.
    if (closedAtLimit && closedAtLimit.openedAfter > 0) {
      problems.delete(bot.id);
      return sessions.turnOff(bot.id, "not opened after a limit", now());
    }
    if (sessions.openedSince(bot.id, now() - countedMilliseconds) >= mostOpenings) {
      problems.delete(bot.id);
      return sessions.turnOff(bot.id, "opened too often", now());
    }
    const program = programs.get(bot.agent);
    problems.delete(bot.id);
    const problem = program ? await open(bot, program, beginAny) : { kind: "agentNotConfigured" as const };
    if (problem && closedAtLimit) return sessions.turnOff(bot.id, "not opened after a limit", now());
    if (problem?.kind === "conversationMissing") return sessions.turnOff(bot.id, "conversation not opened", now());
    if (problem?.kind === "conversationNotChosen") return sessions.turnOff(bot.id, "conversation not chosen", now());
    if (problem) problems.set(bot.id, problem);
  }

  async function settle(id: number): Promise<void> {
    const before = problems.get(id);
    await followBot(id).catch((error: unknown) => {
      problems.set(id, { kind: error instanceof TerminalsError ? "terminalsUnavailable" : "unexpected" });
      throw error;
    });
    if (before && problems.get(id) === before) problems.delete(id);
  }

  async function followBot(id: number): Promise<void> {
    const bot = sessions.bot(id);
    if (!bot || waitsForSend(bot)) return;
    if (bot.session && (await followSession(bot, bot.session)) === "open") return;
    const rest = sessions.bot(id);
    if (rest?.isOn) return reopen(rest);
    const isRemoving = rest !== null && rest.removingSinceMilliseconds !== null;
    // The copy can have a removal that had already begun.
    const old = isRemoving ? await oldTerminalOpen(rest) : null;
    if (old) return void problems.set(id, old);
    problems.delete(id);
    if (isRemoving) store.removeBot(id, now());
  }

  // After the first message the choice is over, so nothing could be confirmed.
  // The confirmation was for the first opening. If the bot wasn't ready then, the user may have opened the conversation elsewhere since.
  function unconfirmedOf({ id }: SessionBot): ChoiceRefusal | null {
    const last = sessions.lastConversation(id);
    return last !== null && sessions.isChosen(id, last) && !sessions.wasReady(id, last) && !sessions.wasUsed(id) ? { kind: "confirmationNeeded" } : null;
  }

  // Null also for a bot that is on, closing or gone, because turning it on says why.
  async function refusalOf(id: number, choice?: Choice): Promise<ChoiceRefusal | null> {
    await settle(id);
    const bot = sessions.bot(id);
    if (!bot || bot.isOn || bot.session) return null;
    if (choice) return choices.refusalOf(bot, choice);
    return (await choices.isNeeded(bot).catch(() => false)) ? { kind: "conversationNotChosen" } : null;
  }

  async function turnOn(id: number, choice?: Choice): Promise<TurnedOn> {
    await settle(id);
    const bot = sessions.bot(id);
    if (!bot) return { kind: "notFound" };
    if (bot.removingSinceMilliseconds !== null) return { kind: "beingRemoved" };
    if (bot.archivedAtMilliseconds !== null) return { kind: "botArchived" };
    if (bot.isOn) return { kind: choice ? "conversationNotOffered" : "alreadyOn" };
    if (bot.session) return { kind: "stillClosing" };
    const program = programs.get(bot.agent);
    if (!program) return { kind: "agentNotConfigured" };
    // Read before the choice is looked at, so a message that begins during that look counts too.
    const isFirst = !sessions.wasUsed(id);
    const refusal = choice ? await choices.refusalOf(bot, choice) : unconfirmedOf(bot);
    if (refusal) return refusal;
    const problem = await open(bot, program, choice && isFirst ? beginFirst : beginAny, choice && { conversation: choice.conversation, isChosen: choice.conversation !== null, isChoice: true });
    // The reason says to the page that the user can choose again, also after a message.
    if (problem?.kind === "conversationMissing") sessions.turnOff(id, "conversation not opened", now());
    return problem ?? { kind: "turnedOn" };
  }

  async function turnOff(id: number): Promise<"turnedOff" | "notFound" | "beingRemoved"> {
    const bot = sessions.bot(id);
    if (!bot) return "notFound";
    if (bot.removingSinceMilliseconds !== null) return "beingRemoved";
    sessions.turnOff(id, null, now());
    await settle(id).catch(() => undefined);
    return "turnedOff";
  }

  async function readyToStart(start: BotStart): Promise<{ readonly bot: SessionBot; readonly program: TeamProgram } | Exclude<StartedAsBot, { readonly kind: "turnedOn" }>> {
    await settle(start.bot);
    const refusal = sessions.startRefusal(start, now());
    if (refusal) return refusal;
    const bot = sessions.bot(start.bot);
    if (!bot) return { kind: "notFound" };
    if (bot.session) return { kind: "stillClosing" };
    const program = programs.get(bot.agent);
    if (!program) return { kind: "agentNotConfigured" };
    return unconfirmedOf(bot) ?? { bot, program };
  }

  // What would refuse the start, without opening anything.
  async function startObstacle(start: BotStart): Promise<StartedAsBot | null> {
    const ready = await readyToStart(start);
    if ("kind" in ready) return ready;
    const opening = await openingFor(ready.bot, ready.program);
    return "kind" in opening ? opening : null;
  }

  // What is refused changes nothing: the bot stays off for the reason that it had.
  async function startAsBot(start: BotStart): Promise<StartedAsBot> {
    const ready = await readyToStart(start);
    if ("kind" in ready) return ready;
    return (await open(ready.bot, ready.program, (_bot, ...saved) => sessions.beginAsBot(start, ...saved))) ?? { kind: "turnedOn" };
  }

  async function stopAsBot(stop: BotStop, isBeingChanged: () => boolean): Promise<StoppedAsBot> {
    const result = sessions.stopAsBot(stop, isBeingChanged, now());
    if (result.kind !== "stopped") return result;
    await settle(stop.bot).catch(() => undefined);
    return { kind: "stopped", isClosed: !sessions.bot(stop.bot)?.session };
  }

  async function turnOffAtLimit(id: number): Promise<void> {
    if (!sessions.bot(id)?.isOn || !sessions.closedAtLimit(id)?.openedAfter) return;
    sessions.turnOff(id, "not opened after a limit", now());
    await settle(id);
  }

  async function remove(id: number): Promise<Removal> {
    const bot = sessions.bot(id);
    if (!bot) return "notFound";
    const old = await oldTerminalOpen(bot);
    if (old) return old;
    sessions.startRemoval(id, now());
    await settle(id).catch(() => undefined);
    return sessions.bot(id) ? "removing" : "removed";
  }

  async function closeOldTerminal(id: number, session: Session): Promise<"closed" | "notOldTerminal" | "notFound"> {
    const terminal = await terminals.read(session.address);
    const bot = sessions.bot(id);
    if (!bot) return "notFound";
    if (!isSameTerminal(terminal, session) || !oldTerminalOf(bot, [terminal], agents, oldTeams)) return "notOldTerminal";
    await terminals.close(session.address);
    await settle(id).catch(() => undefined);
    return "closed";
  }

  const look = (id: number) => inTurn(id, () => settle(id));

  function isLeftOver(terminal: Terminal): boolean {
    const session = Number(terminal.labels[labels.session]);
    return isHere(terminal) && terminal.labels[labels.team] === team && Number.isSafeInteger(session) && !sessions.isOpen(session);
  }

  async function closeOfChange(id: number, session: number): Promise<void> {
    const bot = sessions.bot(id);
    if (bot?.session?.id !== session) return;
    const terminal = await findTerminal(id, bot.session);
    if (terminal && terminal !== "waiting" && terminal.isLive) await close(bot, bot.session, terminal);
  }

  return {
    closeOfChange: (id, session) => inTurn(id, () => closeOfChange(id, session)),
    turnOffAtLimit: (id) => inTurn(id, () => turnOffAtLimit(id)),
    turnOn: (id, choice) => inTurn(id, () => turnOn(id, choice)),
    offerConversations: choices.offer,
    canChoose: choices.canChooseNow,
    refusalOf: (id, choice) => inTurn(id, () => refusalOf(id, choice)),
    turnOff: (id) => inTurn(id, () => turnOff(id)),
    startObstacle: (start) => inTurn(start.bot, () => startObstacle(start)),
    startAsBot: (start) => inTurn(start.bot, () => startAsBot(start)),
    stopAsBot: (stop, isBeingChanged) => inTurn(stop.bot, () => stopAsBot(stop, isBeingChanged)),
    remove: (id) => inTurn(id, () => remove(id)),
    look,
    needsLook: (id, terminal) => {
      const bot = sessions.bot(id);
      if (!bot) return false;
      if (problems.has(id) || bot.removingSinceMilliseconds !== null) return true;
      if (bot.isOn && isFirstReady(bot, bot.session, terminal)) return true;
      return bot.isOn ? !bot.session?.terminal || !isSameTerminal(terminal, bot.session.terminal) : bot.session !== null;
    },
    stateOf: (id, terminal) => {
      const bot = sessions.bot(id);
      return bot && botStateOf(bot, terminal, problems.get(id) ?? null, now());
    },
    followConversation: async (id, mark, sinceMilliseconds, isWanted = () => true) => {
      const bot = sessions.bot(id);
      const found = (await programs.get(bot?.agent ?? "")?.conversations.find(bot?.folder ?? "", mark, sinceMilliseconds, sessions.lastConversation(id))) ?? null;
      if (!found || !bot?.session || !isWanted()) return null;
      return sessions.saveConversation(bot.session.id, found.conversation, found.arrivedAtMilliseconds) === "ofAnotherBot" ? null : found;
    },
    oldTerminalOf: (id, listed) => {
      const bot = oldTeams.length ? sessions.bot(id) : null;
      return bot && oldTerminalOf(bot, listed, agents, oldTeams);
    },
    closeOldTerminal: (id, session) => inTurn(id, () => closeOldTerminal(id, session)),
    whenSettled: (id, step) => inTurn(id, async () => {
      await settle(id);
      return step();
    }),
    isLeftOver,
    closeLeftOver: async (session) => {
      const { address } = session;
      const terminal = await terminals.read(address);
      if (!isSameTerminal(terminal, session) || !isLeftOver(terminal)) return "notLeftOver";
      await terminals.close(address);
      return "closed";
    },
  };
}
