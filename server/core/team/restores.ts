import type { RestoredMessage, RestoreStore, SavedRestore, SentRestored } from "../ports/restores.ts";

const mostMessages = 50;

export type RestoredLine = Omit<RestoredMessage, "bot" | "room" | "isInLaterCopy"> & {
  readonly bot: string;
  readonly room: string | null;
  readonly botId: number;
  readonly cannotSendBecause: "alreadySent" | "inLaterCopy" | "inDoubt" | "botRemoved" | "botArchived" | "roomRemoved" | "leftRoom" | null;
};

export type TeamRestores = {
  readonly list: () => readonly SavedRestore[];
  readonly part: (restore: number, before: number | null) => { readonly messages: readonly RestoredLine[]; readonly hasMore: boolean } | null;
  readonly close: (restore: number) => boolean;
  readonly send: (delivery: number) => SentRestored["kind"];
};

export type RestoresOptions = { readonly store: RestoreStore; readonly onChange: () => void; readonly now: () => number };

function obstacleOf({ outcome, isSentAgain, isInLaterCopy, bot, room }: RestoredMessage): RestoredLine["cannotSendBecause"] {
  if (isInLaterCopy) return "inLaterCopy";
  if (isSentAgain) return "alreadySent";
  if (outcome === "inDoubt") return "inDoubt";
  if (bot.isRemoved) return "botRemoved";
  if (bot.isArchived) return "botArchived";
  if (room?.isRemoved) return "roomRemoved";
  return room && !room.hasBot ? "leftRoom" : null;
}

const lineOf = ({ isInLaterCopy, ...message }: RestoredMessage): RestoredLine => ({
  ...message, bot: message.bot.name, room: message.room?.name ?? null, botId: message.bot.id, cannotSendBecause: obstacleOf({ ...message, isInLaterCopy }),
});

export function createTeamRestores({ store, onChange, now }: RestoresOptions): TeamRestores {
  return {
    list: () => store.restores(),
    part: (restore, before) => {
      const messages = store.restoredMessages(restore, before, mostMessages + 1);
      return messages && { messages: messages.slice(0, mostMessages).map(lineOf), hasMore: messages.length > mostMessages };
    },
    close: (restore) => {
      const isClosed = store.closeNotice(restore, now());
      if (isClosed) onChange();
      return isClosed;
    },
    send: (delivery) => {
      const { kind } = store.sendRestored(delivery, now());
      if (kind === "sent") onChange();
      return kind;
    },
  };
}
