import type { Holder, OldConversations, OldList } from "../ports/old-conversations.ts";
import type { SessionBot, SessionStore } from "../ports/sessions.ts";

// Null begins a new conversation.
export type Choice = { readonly conversation: string | null; readonly isConfirmed: boolean };

export type ChoiceRefusal =
  | { readonly kind: "conversationNotOffered" | "conversationNotFound" | "conversationUnreadable" | "confirmationNeeded" }
  | { readonly kind: "conversationOfBot"; readonly bot: number }
  | ({ readonly kind: "conversationOpen" } & Holder);

type NoBot = { readonly kind: "notFound" };
export type Offered = { readonly kind: "offered"; readonly list: OldList } | NoBot | { readonly kind: "conversationNotOffered" | "conversationUnreadable" };

export type Choices = {
  readonly offer: (bot: number) => Promise<Offered>;
  readonly refusalOf: (bot: SessionBot, choice: Choice) => Promise<ChoiceRefusal | null>;
  readonly holderOf: (bot: SessionBot, conversation: string) => Promise<Holder | null>;
};

export type ChoicesOptions = {
  readonly sessions: Pick<SessionStore, "bot" | "wasReady" | "lastConversation" | "isChosen" | "ownerOf">;
  readonly filesOf: (agent: string) => OldConversations | undefined;
  readonly exists: (bot: SessionBot, conversation: string) => Promise<boolean>;
};

export function createChoices({ sessions, filesOf, exists }: ChoicesOptions): Choices {
  // Without this second case, a bot whose chosen conversation was deleted could never open again.
  async function lostItsChoice(bot: SessionBot): Promise<boolean> {
    const last = sessions.lastConversation(bot.id);
    return last !== null && sessions.isChosen(bot.id, last) && !(await exists(bot, last));
  }

  const canChoose = async (bot: SessionBot) => !bot.isOn && !bot.session && (!sessions.wasReady(bot.id) || (await lostItsChoice(bot)));

  // The proof is a file that Claude Code doesn't document, so it only refuses. A failure to read it proves nothing.
  const holderOf = async ({ agent }: SessionBot, conversation: string) => (await filesOf(agent)?.holderOf(conversation).catch(() => null)) ?? null;

  async function look(bot: SessionBot): Promise<Exclude<Offered, NoBot>> {
    const files = filesOf(bot.agent);
    try {
      if (!files || !(await canChoose(bot))) return { kind: "conversationNotOffered" };
      return { kind: "offered", list: await files.list(bot.folder) };
    } catch {
      return { kind: "conversationUnreadable" };
    }
  }

  return {
    holderOf,
    offer: async (id) => {
      const bot = sessions.bot(id);
      return bot ? look(bot) : { kind: "notFound" };
    },
    refusalOf: async (bot, { conversation, isConfirmed }) => {
      const offered = await look(bot);
      if (offered.kind !== "offered") return { kind: offered.kind };
      if (conversation === null) return null;
      if (!offered.list.conversations.some(({ id }) => id === conversation)) return { kind: "conversationNotFound" };
      const owner = sessions.ownerOf(conversation);
      if (owner !== null && owner !== bot.id) return { kind: "conversationOfBot", bot: owner };
      const holder = await holderOf(bot, conversation);
      if (holder) return { kind: "conversationOpen", ...holder };
      return isConfirmed ? null : { kind: "confirmationNeeded" };
    },
  };
}
