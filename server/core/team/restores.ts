import type { RestoredMessage, RestoreStore, SavedRestore, SentRestored } from "../ports/restores.ts";

const mostMessages = 50;

export type RestoredLine = Omit<RestoredMessage, "bot" | "room"> & {
  readonly bot: string;
  readonly room: string | null;
  readonly isBotOn: boolean;
  readonly cannotSendBecause: "alreadySent" | "inDoubt" | "botRemoved" | "roomRemoved" | "leftRoom" | "roomsWithoutAnswers" | null;
};

export type TeamRestores = {
  readonly list: () => readonly SavedRestore[];
  readonly part: (restore: number, before: number | null) => { readonly messages: readonly RestoredLine[]; readonly hasMore: boolean } | null;
  readonly close: (restore: number) => boolean;
  readonly send: (delivery: number) => SentRestored["kind"];
};

export type RestoresOptions = { readonly store: RestoreStore; readonly onChange: () => void; readonly now: () => number };

function obstacleOf({ outcome, isSentAgain, bot, room }: RestoredMessage): RestoredLine["cannotSendBecause"] {
  if (outcome === "inDoubt") return "inDoubt";
  if (isSentAgain) return "alreadySent";
  if (bot.isRemoved) return "botRemoved";
  if (!room) return null;
  if (room.isRemoved) return "roomRemoved";
  return room.hasBot ? "roomsWithoutAnswers" : "leftRoom";
}

const lineOf = (message: RestoredMessage): RestoredLine => ({
  ...message, bot: message.bot.name, room: message.room?.name ?? null, isBotOn: message.bot.isOn, cannotSendBecause: obstacleOf(message),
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
      const { kind } = store.sendRestored(delivery);
      if (kind === "sent") onChange();
      return kind;
    },
  };
}
