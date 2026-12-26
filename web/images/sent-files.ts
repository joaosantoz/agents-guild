import type { Unseen } from "./shown.ts";

// A file that went with a message. `whose` is the bot of the conversation, and null in a room.
export type SentFile = { readonly id: string; readonly name: string; readonly atMilliseconds: number; readonly whose: string | null };
export type SentText = { readonly kind: "text"; readonly text: string } | { readonly kind: Unseen };
type Removed = { readonly refusal: string | null };

type Tools = {
  readonly read: (id: string) => Promise<SentText>;
  readonly remove: (id: string) => Promise<string | null>;
  readonly show: (unseen: ReadonlyMap<string, Unseen>) => void;
};

export const unseenFileFor = (code: string): Unseen => ({ attached_file_deleted: "deleted", attached_file_not_here: "notHere", attached_file_not_found: "notHere" } as const)[code] ?? "unreadable";

const unseenEnds: Readonly<Record<Unseen, string>> = { deleted: " deleted", notHere: " isn't on this computer", unreadable: " can't be read." };
export const unseenEnd = (unseen: Unseen | null): string => (unseen ? unseenEnds[unseen] : "");

export const pdfText = "A PDF can't be opened here. The bot can read it.";

// What the page learns when it opens or deletes a file. The server says only the deletion, at the next reading of the conversation.
export function createSentFiles({ read, remove, show }: Tools) {
  let unseen: ReadonlyMap<string, Unseen> = new Map();

  function mark(id: string, next: Unseen | null): void {
    if (unseen.get(id) === "deleted") return;
    const others = [...unseen].filter(([one]) => one !== id);
    unseen = new Map(next ? [...others, [id, next]] : others);
    show(unseen);
  }

  return {
    read: async (id: string): Promise<string | null> => {
      const answer = await read(id);
      mark(id, answer.kind === "text" ? null : answer.kind);
      return answer.kind === "text" ? answer.text : null;
    },
    remove: async (id: string): Promise<Removed> => {
      const refusal = await remove(id);
      if (refusal === null) mark(id, "deleted");
      return { refusal };
    },
  };
}
