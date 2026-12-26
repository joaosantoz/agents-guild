import type { Holder, OldConversations, OldList } from "../ports/old-conversations.ts";
import type { SessionBot, SessionStore } from "../ports/sessions.ts";

// Null begins a new conversation.
export type Choice = { readonly conversation: string | null; readonly isConfirmed: boolean };

export type ChoiceRefusal =
  | { readonly kind: "conversationNotOffered" | "conversationNotFound" | "conversationNotChosen" | "conversationUnreadable" | "confirmationNeeded" }
  | { readonly kind: "conversationOfBot"; readonly bot: number }
  | ({ readonly kind: "conversationOpen" } & Holder);

type NoBot = { readonly kind: "notFound" };
export type Offered = { readonly kind: "offered"; readonly list: OldList; readonly present: { readonly id: string; readonly isNew: boolean } | null } | NoBot | { readonly kind: "conversationNotOffered" | "conversationUnreadable" };

export type Choices = {
  readonly offer: (bot: number) => Promise<Offered>;
  // Without looking at the files.
  readonly canChooseNow: (bot: number) => boolean;
  // The user has to choose before the first opening. In doubt, also when a file can't be read.
  readonly isNeeded: (bot: SessionBot) => Promise<boolean>;
  readonly refusalOf: (bot: SessionBot, choice: Choice) => Promise<ChoiceRefusal | null>;
  readonly holderOf: (bot: SessionBot, conversation: string) => Promise<Holder | null>;
};

export type ChoicesOptions = {
  readonly sessions: Pick<SessionStore, "bot" | "wasUsed" | "lastConversation" | "isChosen" | "isBegun" | "ownerOf">;
  readonly filesOf: (agent: string) => OldConversations | undefined;
  readonly exists: (bot: SessionBot, conversation: string) => Promise<boolean>;
};

// A bot that changed its folder leaves its conversation in the place of the old one, where another bot can be now.
export const offeredTo = (bot: number, list: OldList, ownerOf: (conversation: string) => number | null): OldList => ({ ...list, conversations: list.conversations.filter(({ id }) => [null, bot].includes(ownerOf(id))) });

export const hasSomethingToChoose = ({ conversations, unreadable, hasMore }: OldList): boolean => conversations.length > 0 || unreadable > 0 || hasMore;

export function createChoices({ sessions, filesOf, exists }: ChoicesOptions): Choices {
  // Without this second case, a bot whose chosen conversation was deleted could never open again.
  async function lostItsChoice(bot: SessionBot): Promise<boolean> {
    const last = sessions.lastConversation(bot.id);
    return last !== null && sessions.isChosen(bot.id, last) && !(await exists(bot, last));
  }

  const canChoose = async (bot: SessionBot) => bot.removingSinceMilliseconds === null && (!sessions.wasUsed(bot.id) || (!bot.isOn && (await lostItsChoice(bot))));

  // The proof is a file that Claude Code doesn't document, so it only refuses. A failure to read it proves nothing.
  const holderOf = async ({ agent }: SessionBot, conversation: string) => (await filesOf(agent)?.holderOf(conversation).catch(() => null)) ?? null;

  async function look(bot: SessionBot): Promise<Exclude<Offered, NoBot>> {
    const files = filesOf(bot.agent);
    try {
      if (!files || !(await canChoose(bot))) return { kind: "conversationNotOffered" };
      const list = offeredTo(bot.id, await files.list(bot.folder), sessions.ownerOf);
      const id = bot.session?.conversation ?? null;
      const present = id === null ? null : { id, isNew: sessions.isBegun(bot.id, id) };
      return { kind: "offered", present, list: present?.isNew ? { ...list, conversations: list.conversations.filter((one) => one.id !== id) } : list };
    } catch {
      return { kind: "conversationUnreadable" };
    }
  }

  function canChooseNow(id: number): boolean {
    const bot = sessions.bot(id);
    if (!bot || bot.removingSinceMilliseconds !== null || !filesOf(bot.agent)) return false;
    return !sessions.wasUsed(id) || (!bot.isOn && bot.offReason === "conversation not opened");
  }

  return {
    holderOf,
    canChooseNow,
    offer: async (id) => {
      const bot = sessions.bot(id);
      return bot ? look(bot) : { kind: "notFound" };
    },
    // A session without a conversation came from an import, and isn't a choice.
    isNeeded: async (bot) => {
      const files = filesOf(bot.agent);
      if (!files || sessions.lastConversation(bot.id) !== null) return false;
      return hasSomethingToChoose(offeredTo(bot.id, await files.list(bot.folder), sessions.ownerOf));
    },
    refusalOf: async (bot, { conversation, isConfirmed }) => {
      const offered = await look(bot);
      if (offered.kind !== "offered") return { kind: offered.kind };
      if (conversation === null) return null;
      const owner = sessions.ownerOf(conversation);
      if (owner !== null && owner !== bot.id) return { kind: "conversationOfBot", bot: owner };
      if (!offered.list.conversations.some(({ id }) => id === conversation)) return { kind: "conversationNotFound" };
      const holder = await holderOf(bot, conversation);
      if (holder) return { kind: "conversationOpen", ...holder };
      return isConfirmed ? null : { kind: "confirmationNeeded" };
    },
  };
}
