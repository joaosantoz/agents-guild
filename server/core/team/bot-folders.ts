import type { Agent } from "../ports/agent.ts";
import type { BotFolderStore, FolderAsked, FolderRefusal } from "../ports/bot-folders.ts";
import type { CheckRunner } from "../ports/checks.ts";
import type { Folders } from "../ports/folders.ts";
import type { Holder } from "../ports/old-conversations.ts";
import type { OldTeam } from "../ports/restores.ts";
import type { SessionBot, SessionStore } from "../ports/sessions.ts";
import type { Terminals } from "../ports/terminals.ts";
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
export type LookedAtFolder = ({ readonly kind: "possible" } & FolderLook) | FolderProblem;
export type ChangedFolder = { readonly kind: "changed" } | { readonly kind: "folderChanged" } | FolderProblem;

export type FolderConfirmed = FolderAsked & { readonly from: string; readonly conversation: ConversationAfter };

export type BotFoldersOptions = {
  readonly store: BotFolderStore;
  readonly sessions: Pick<SessionStore, "bot" | "lastConversation" | "ownerOf">;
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
  async function openElsewhere(bot: SessionBot): Promise<FolderProblem | null> {
    if (oldTerminalOf(bot, await terminals.list(), agents, oldTeams)) return { kind: "oldTerminal" };
    const last = sessions.lastConversation(bot.id);
    const holder = last === null ? null : await programs.get(bot.agent)?.oldConversations?.holderOf(last).catch(() => null);
    return holder ? { kind: "conversationOpen", ...holder } : null;
  }

  async function read(asked: FolderAsked): Promise<{ readonly look: LookedAtFolder; readonly isLost: boolean }> {
    const looked = store.look(asked);
    if (looked.kind !== "possible") return refused(looked);
    const bot = sessions.bot(asked.bot);
    if (!bot) return refused({ kind: "notFound" });
    const problem = await openElsewhere(bot);
    if (problem) return refused(problem);
    const { folder } = looked;
    const [{ after, isLost }, present, instructions] = await Promise.all([conversationIn(bot, folder), folders.realPath(bot.folder).catch(() => null), folders.textOf(folder, instructionsFile).catch(() => "")]);
    const identity = runner.identityOf(folder);
    const checks = store.checksOf(bot.id).filter(({ check }) => stateOfCheck(check, identity) !== "ready").map(({ card }) => card);
    return { look: { kind: "possible", folder, isPresentThere: present === bot.folder, conversation: after, checks, hasInstructions: instructions !== null }, isLost };
  }

  async function change({ from, conversation, ...asked }: FolderConfirmed): Promise<ChangedFolder> {
    const { look, isLost } = await read(asked);
    if (look.kind !== "possible") return look;
    if (look.conversation !== conversation || sessions.bot(asked.bot)?.folder !== from) return { kind: "folderChanged" };
    await keepUsage(asked.bot);
    const changed = store.change({ ...asked, from, losesConversation: isLost });
    if (changed.kind === "changed") onChange();
    return changed;
  }

  return {
    look: async (asked) => (await read(asked)).look,
    // In the turn of the bot, so it can't be turned on in the middle.
    change: (confirmed) => live.whenSettled(confirmed.bot, () => change(confirmed)),
  };
}
