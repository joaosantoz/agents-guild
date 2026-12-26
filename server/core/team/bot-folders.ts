import type { Agent } from "../ports/agent.ts";
import type { BotFolderStore, FolderAsked, FolderRefusal, Moving } from "../ports/bot-folders.ts";
import type { CheckRunner } from "../ports/checks.ts";
import { type Folders, isInside } from "../ports/folders.ts";
import type { Holder } from "../ports/old-conversations.ts";
import type { OldTeam } from "../ports/restores.ts";
import type { SessionBot, SessionStore } from "../ports/sessions.ts";
import type { Terminal, Terminals } from "../ports/terminals.ts";
import { stateOfCheck } from "./card-checks.ts";
import { instructionsFile } from "./instructions-file.ts";
import { hasSomethingToChoose, offeredTo } from "./old-conversations.ts";
import { oldTerminalOf } from "./rules.ts";
import type { Sessions, TeamProgram } from "./sessions.ts";

// "none" is a bot without a conversation yet. With "unknown", the bot only opens after its conversation can be read.
export type ConversationAfter = "goesOn" | "choose" | "beginsNew" | "none" | "unknown";

export type FolderLook = {
  readonly folder: string;
  readonly isPresentThere: boolean;
  readonly conversation: ConversationAfter;
  readonly checks: readonly string[];
  readonly hasInstructions: boolean;
};

export type FolderProblem = FolderRefusal | { readonly kind: "oldTerminal" } | ({ readonly kind: "conversationOpen" } & Holder);
type OneLooked = ({ readonly kind: "possible" } & FolderLook) | FolderProblem;

// Another bot whose folder isn't there, with the folder that it would have. A bot with a problem can't change.
export type LostFolder = { readonly bot: number; readonly from: string; readonly folder: string; readonly look: OneLooked };
// The beginning of the paths that is different now, the same for all of them.
export type LostTogether = { readonly from: string; readonly to: string; readonly bots: readonly LostFolder[] };

export type LookedAtFolder = ({ readonly kind: "possible"; readonly others: LostTogether | null } & FolderLook) | FolderProblem;
export type ChangedFolder = { readonly kind: "changed" } | (({ readonly kind: "folderChanged" } | FolderProblem) & { readonly bot: number });

export type OtherConfirmed = { readonly bot: number; readonly folder: string; readonly from: string; readonly conversation: ConversationAfter };
export type FolderConfirmed = OtherConfirmed & { readonly reusesFolder: boolean; readonly others: readonly OtherConfirmed[] };

export type BotFoldersOptions = {
  readonly store: BotFolderStore;
  readonly sessions: Pick<SessionStore, "bots" | "bot" | "lastConversation" | "ownerOf">;
  readonly live: Pick<Sessions, "whenSettled">;
  readonly programs: ReadonlyMap<string, Pick<TeamProgram, "conversations" | "oldConversations">>;
  readonly terminals: Pick<Terminals, "list">;
  readonly agents: readonly Agent[];
  readonly oldTeams: readonly OldTeam[];
  readonly folders: Pick<Folders, "realPath" | "textOf">;
  readonly runner: Pick<CheckRunner, "identityOf">;
  // The files that weren't read yet stay with the bot, and don't go to the next one that has the old folder.
  readonly keepUsage: (bot: number) => Promise<void>;
  readonly onChange: () => void;
};

export type BotFolders = {
  readonly look: (asked: FolderAsked) => Promise<LookedAtFolder>;
  readonly change: (confirmed: FolderConfirmed) => Promise<ChangedFolder>;
};

const partsOf = (path: string): readonly string[] => path.split("/");
const pathOf = (parts: readonly string[]): string => parts.join("/") || "/";

// Without what is the same at the end of the two paths. Null when not even the name of the folder is the same.
export function beginningsOf(from: string, to: string): { readonly from: string; readonly to: string } | null {
  const [before, after] = [partsOf(from), partsOf(to)];
  const longest = Math.min(before.length, after.length) - 1;
  const different = Array.from({ length: longest }, (_item, index) => index + 1).find((count) => before.at(-count) !== after.at(-count));
  const same = different === undefined ? longest : different - 1;
  return same === 0 || from === to ? null : { from: pathOf(before.slice(0, -same)), to: pathOf(after.slice(0, -same)) };
}

const restOf = (path: string, beginning: string): string => path.slice(beginning === "/" ? 0 : beginning.length);
const under = (beginning: string, rest: string): string => `${beginning === "/" ? "" : beginning}${rest}` || "/";

// The folder that contains all of them.
function commonOf(paths: readonly string[]): string {
  const [first = [], ...others] = paths.map((path) => partsOf(path).slice(0, -1));
  const end = first.findIndex((part, index) => others.some((parts) => parts[index] !== part));
  return pathOf(end === -1 ? first : first.slice(0, end));
}

const refused = (look: FolderProblem) => ({ look, isLost: false });

type Kept = { readonly after: ConversationAfter; readonly isLost: boolean };

export function createBotFolders({ store, sessions, live, programs, terminals, agents, oldTeams, folders, runner, keepUsage, onChange }: BotFoldersOptions): BotFolders {
  // Only a file that surely isn't there loses the conversation.
  async function conversationIn({ id, agent }: SessionBot, folder: string): Promise<Kept> {
    const last = sessions.lastConversation(id);
    if (last === null) return { after: "none", isLost: false };
    const program = programs.get(agent);
    const isThere = await program?.conversations.exists(folder, last, true).catch(() => undefined);
    if (isThere === undefined) return { after: "unknown", isLost: false };
    if (isThere) return { after: "goesOn", isLost: false };
    const list = await program?.oldConversations?.list(folder).catch(() => null);
    if (list === null) return { after: "unknown", isLost: true };
    return { after: list && hasSomethingToChoose(offeredTo(id, list, sessions.ownerOf)) ? "choose" : "beginsNew", isLost: true };
  }

  // Both would leave two programs in one conversation.
  async function openElsewhere(bot: SessionBot, listed: readonly Terminal[]): Promise<FolderProblem | null> {
    if (oldTerminalOf(bot, listed, agents, oldTeams)) return { kind: "oldTerminal" };
    const last = sessions.lastConversation(bot.id);
    const holder = last === null ? null : await programs.get(bot.agent)?.oldConversations?.holderOf(last).catch(() => null);
    return holder ? { kind: "conversationOpen", ...holder } : null;
  }

  async function read(asked: FolderAsked, listed: readonly Terminal[], together: readonly Moving[] = []): Promise<{ readonly look: OneLooked; readonly isLost: boolean }> {
    const looked = store.look(asked, together);
    if (looked.kind !== "possible") return refused(looked);
    const bot = sessions.bot(asked.bot);
    if (!bot) return refused({ kind: "notFound" });
    const problem = await openElsewhere(bot, listed);
    if (problem) return refused(problem);
    const { folder } = looked;
    const [{ after, isLost }, present, instructions] = await Promise.all([conversationIn(bot, folder), folders.realPath(bot.folder).catch(() => null), folders.textOf(folder, instructionsFile).catch(() => "")]);
    const identity = runner.identityOf(folder);
    const checks = store.checksOf(bot.id).filter(({ check }) => stateOfCheck(check, identity) !== "ready").map(({ card }) => card);
    return { look: { kind: "possible", folder, isPresentThere: present === bot.folder, conversation: after, checks, hasInstructions: instructions !== null }, isLost };
  }

  async function lostWith(asked: FolderAsked, folder: string, listed: readonly Terminal[]): Promise<LostTogether | null> {
    const from = sessions.bot(asked.bot)?.folder ?? folder;
    const beginnings = beginningsOf(from, folder);
    if (!beginnings) return null;
    const near = sessions.bots().flatMap((id) => sessions.bot(id) ?? []).filter((bot) => bot.id !== asked.bot && bot.removingSinceMilliseconds === null && isInside(bot.folder, beginnings.from));
    // A folder that can't be read may still be there, so its bot isn't offered.
    const areMissing = await Promise.all(near.map(async (bot) => (await folders.realPath(bot.folder).catch(() => bot.folder)) !== bot.folder));
    const lost = near.filter((_bot, index) => areMissing[index]).map((bot) => ({ bot: bot.id, from: bot.folder, folder: under(beginnings.to, restOf(bot.folder, beginnings.from)) }));
    if (!lost.length) return null;
    const together = [{ bot: asked.bot, folder }, ...lost];
    const bots = await Promise.all(lost.map(async (one): Promise<LostFolder> => {
      const { look } = await read({ bot: one.bot, folder: one.folder, reusesFolder: false }, listed, together);
      return { ...one, folder: look.kind === "possible" ? look.folder : one.folder, look };
    }));
    const common = commonOf([from, ...lost.map((one) => one.from)]);
    return { from: common, to: under(beginnings.to, restOf(common, beginnings.from)), bots };
  }

  async function lookWithOthers(asked: FolderAsked): Promise<LookedAtFolder> {
    const listed = await terminals.list();
    const { look } = await read(asked, listed);
    return look.kind === "possible" ? { ...look, others: await lostWith(asked, look.folder, listed) } : look;
  }

  async function change(asked: readonly (OtherConfirmed & { readonly reusesFolder: boolean })[]): Promise<ChangedFolder> {
    const listed = await terminals.list();
    const seen = await Promise.all(asked.map(async (one) => ({ ...one, ...(await read(one, listed, asked)) })));
    for (const { bot, look, conversation, from } of seen) {
      if (look.kind !== "possible") return { ...look, bot };
      if (look.conversation !== conversation || sessions.bot(bot)?.folder !== from) return { kind: "folderChanged", bot };
    }
    for (const { bot } of asked) await keepUsage(bot);
    const changed = store.change(seen.map(({ bot, folder, reusesFolder, from, isLost }) => ({ bot, folder, reusesFolder, from, losesConversation: isLost })));
    if (changed.kind === "changed") onChange();
    return changed;
  }

  // Always in the order of their numbers, so two changes never wait for each other.
  const inTheTurnsOf = ([bot, ...rest]: readonly number[], step: () => Promise<ChangedFolder>): Promise<ChangedFolder> => (bot === undefined ? step() : live.whenSettled(bot, () => inTheTurnsOf(rest, step)));

  return {
    look: lookWithOthers,
    // In the turn of each bot, so none can be turned on in the middle.
    change: ({ others, ...first }) => {
      const all = [first, ...others.map((other) => ({ ...other, reusesFolder: false }))];
      return inTheTurnsOf(all.map(({ bot }) => bot).toSorted((one, other) => one - other), () => change(all));
    },
  };
}
