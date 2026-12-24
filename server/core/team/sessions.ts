import { type Address, formatAddress } from "../ports/address.ts";
import type { Agent, TeamAgent } from "../ports/agent.ts";
import type { Conversations, Found } from "../ports/conversations.ts";
import type { Folders } from "../ports/folders.ts";
import type { BotSession, SessionBot, SessionStore } from "../ports/sessions.ts";
import type { Store } from "../ports/store.ts";
import { type Terminal, TerminalsError, type Terminals } from "../ports/terminals.ts";
import { labels } from "../agents/view.ts";
import { agentIn, type BotState, botStateOf, countedMilliseconds, foldersOf, hasLabelsOf, isHere, isSameTerminal, labelsOf, mostOpenings, type Obstacle, type Problem, terminalName, wasClosedOnPurpose } from "./rules.ts";

const longestDoubt = 10_000;
const longestSend = 10_000;

export type TeamProgram = { readonly agent: TeamAgent; readonly conversations: Conversations };

export type SessionsOptions = {
  readonly team: string;
  readonly store: Pick<Store, "removeBot">;
  readonly sessions: SessionStore;
  readonly terminals: Pick<Terminals, "list" | "read" | "open" | "close">;
  readonly folders: Pick<Folders, "realPath">;
  readonly agents: readonly Agent[];
  readonly programs: ReadonlyMap<string, TeamProgram>;
  readonly now: () => number;
  readonly newConversation: () => string;
};

export type TurnedOn = { readonly kind: "turnedOn" | "alreadyOn" | "notFound" | "beingRemoved" | "stillClosing" | "agentNotConfigured" } | Obstacle;

export type Sessions = {
  readonly turnOn: (bot: number) => Promise<TurnedOn>;
  readonly turnOff: (bot: number) => Promise<"turnedOff" | "notFound" | "beingRemoved">;
  readonly remove: (bot: number) => Promise<"removed" | "removing" | "notFound">;
  readonly look: (bot: number) => Promise<void>;
  readonly lookAtAll: () => Promise<void>;
  readonly stateOf: (bot: number, terminal: Terminal | null) => BotState | null;
  readonly followConversation: (bot: number, mark: string, sinceMilliseconds: number) => Promise<Found | null>;
  readonly leftOver: () => Promise<readonly Terminal[]>;
  readonly closeLeftOver: (address: Address) => Promise<"closed" | "notLeftOver">;
};

export function createSessions({ team, store, sessions, terminals, folders, agents, programs, now, newConversation }: SessionsOptions): Sessions {
  const startedAtMilliseconds = now();
  const doubts = new Map<number, number>();
  const problems = new Map<number, Problem>();
  const lastSteps = new Map<number, Promise<unknown>>();

  function inTurn<Value>(bot: number, step: () => Promise<Value>): Promise<Value> {
    const result = (lastSteps.get(bot) ?? Promise.resolve()).then(step);
    const settled = result.then(() => undefined, () => undefined);
    lastSteps.set(bot, settled);
    void settled.then(() => lastSteps.get(bot) === settled && lastSteps.delete(bot));
    return result;
  }

  async function obstacleOf({ id, folder }: SessionBot): Promise<Obstacle | null> {
    if ((await folders.realPath(folder)) !== folder) return { kind: "folderMissing" };
    const live = (await terminals.list()).filter(isHere);
    const sameName = live.find(({ name }) => name === terminalName(team, id));
    if (sameName) return { kind: "nameInUse", address: formatAddress(sameName.session.address) };
    const places = [...new Set(live.flatMap(foldersOf))];
    const realPaths = new Map(await Promise.all(places.map(async (place) => [place, (await folders.realPath(place).catch(() => null)) ?? place] as const)));
    const other = agentIn(folder, live, agents, realPaths);
    return other && { kind: "agentInFolder", address: formatAddress(other.session.address) };
  }

  async function open(bot: SessionBot, { agent, conversations }: TeamProgram): Promise<void> {
    const last = sessions.lastConversation(bot.id);
    const resumes = last !== null && (await conversations.exists(bot.folder, last));
    const conversation = resumes ? last : newConversation();
    const session = sessions.begin(bot.id, conversation, now());
    const opening = await terminals.open({
      machine: null,
      name: terminalName(team, bot.id),
      directory: bot.folder,
      labels: labelsOf(team, session),
      command: resumes ? agent.resumeCommand(conversation) : agent.beginCommand(conversation),
    }).catch((error: unknown) => (error instanceof TerminalsError && error.nothingHappened ? "nothingOpened" : "unconfirmed"));
    if (opening === "nothingOpened") {
      sessions.end(session, now(), null);
      problems.set(bot.id, { kind: "notOpened" });
      return;
    }
    const terminal = opening === "unconfirmed" ? null : await terminals.read(opening).catch(() => null);
    if (terminal && hasLabelsOf(terminal, team, session)) return sessions.locate(session, terminal.session);
    doubts.set(session, now());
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

  function endSession({ id, isOn }: SessionBot, session: BotSession, terminal: Terminal | null): "ended" {
    sessions.end(session.id, now(), isOn && wasClosedOnPurpose(terminal?.end ?? null) ? "terminal closed" : null);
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

  async function followSession(bot: SessionBot, session: BotSession): Promise<"open" | "ended"> {
    const terminal = await findTerminal(bot.id, session);
    if (terminal === "waiting") return "open";
    if (!terminal?.isLive) return endSession(bot, session, terminal);
    if (!bot.isOn) return close(bot, session, terminal);
    problems.delete(bot.id);
    return "open";
  }

  async function reopen(bot: SessionBot): Promise<void> {
    if (sessions.openedSince(bot.id, now() - countedMilliseconds) >= mostOpenings) {
      problems.delete(bot.id);
      return sessions.turnOff(bot.id, "opened too often");
    }
    const program = programs.get(bot.agent);
    const obstacle: Problem | null = program ? await obstacleOf(bot) : { kind: "notOpened" };
    if (obstacle) return void problems.set(bot.id, obstacle);
    problems.delete(bot.id);
    if (program) await open(bot, program);
  }

  async function settle(id: number): Promise<void> {
    const bot = sessions.bot(id);
    if (!bot || waitsForSend(bot)) return;
    if (bot.session && (await followSession(bot, bot.session)) === "open") return;
    const rest = sessions.bot(id);
    if (rest?.isOn) return reopen(rest);
    problems.delete(id);
    if (rest && rest.removingSinceMilliseconds !== null) store.removeBot(id, now());
  }

  async function turnOn(id: number): Promise<TurnedOn> {
    await settle(id);
    const bot = sessions.bot(id);
    if (!bot) return { kind: "notFound" };
    if (bot.removingSinceMilliseconds !== null) return { kind: "beingRemoved" };
    if (bot.isOn) return { kind: "alreadyOn" };
    if (bot.session) return { kind: "stillClosing" };
    const program = programs.get(bot.agent);
    if (!program) return { kind: "agentNotConfigured" };
    const obstacle = await obstacleOf(bot);
    if (obstacle) return obstacle;
    await open(bot, program);
    return { kind: "turnedOn" };
  }

  async function turnOff(id: number): Promise<"turnedOff" | "notFound" | "beingRemoved"> {
    const bot = sessions.bot(id);
    if (!bot) return "notFound";
    if (bot.removingSinceMilliseconds !== null) return "beingRemoved";
    sessions.turnOff(id, null);
    await settle(id).catch(() => undefined);
    return "turnedOff";
  }

  async function remove(id: number): Promise<"removed" | "removing" | "notFound"> {
    if (!sessions.bot(id)) return "notFound";
    sessions.startRemoval(id, now());
    await settle(id).catch(() => undefined);
    return sessions.bot(id) ? "removing" : "removed";
  }

  const look = (id: number) => inTurn(id, () => settle(id));

  function isLeftOver(terminal: Terminal): boolean {
    const session = Number(terminal.labels[labels.session]);
    return isHere(terminal) && terminal.labels[labels.team] === team && Number.isSafeInteger(session) && !sessions.isOpen(session);
  }

  return {
    turnOn: (id) => inTurn(id, () => turnOn(id)),
    turnOff: (id) => inTurn(id, () => turnOff(id)),
    remove: (id) => inTurn(id, () => remove(id)),
    look,
    lookAtAll: async () => void (await Promise.allSettled(sessions.bots().map(look))),
    stateOf: (id, terminal) => {
      const bot = sessions.bot(id);
      return bot && botStateOf(bot, terminal, problems.get(id) ?? null, now());
    },
    followConversation: async (id, mark, sinceMilliseconds) => {
      const bot = sessions.bot(id);
      const found = (await programs.get(bot?.agent ?? "")?.conversations.find(bot?.folder ?? "", mark, sinceMilliseconds)) ?? null;
      if (!found || !bot?.session) return null;
      return sessions.saveConversation(bot.session.id, found.conversation) === "saved" ? found : null;
    },
    leftOver: async () => (await terminals.list()).filter(isLeftOver),
    closeLeftOver: async (address) => {
      const terminal = await terminals.read(address);
      if (!terminal || !isLeftOver(terminal)) return "notLeftOver";
      await terminals.close(address);
      return "closed";
    },
  };
}
