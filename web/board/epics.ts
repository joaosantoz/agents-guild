import type { EpicView } from "../../contract/board.ts";
import type { Box } from "./model.ts";
import type { BoardRequests, Sent } from "./requests.ts";

const alreadyRemoved = "This epic was already removed.";
const noAnswer = "The server didn't answer, so the app doesn't know if it was saved. Look at the list before you try again.";

export const byName = (epics: readonly EpicView[]): readonly EpicView[] => epics.toSorted((one, other) => one.name.localeCompare(other.name));

export const progress = ({ cardCount, doneCount }: EpicView): string => (cardCount ? `${doneCount} of ${cardCount} done` : "No cards");

export function removalText({ cardCount }: EpicView): string {
  if (!cardCount) return "It has no cards.";
  return cardCount === 1 ? "1 card leaves it. It stays on the board." : `${cardCount} cards leave it. They stay on the board.`;
}

function problemOf(sent: Exclude<Sent<unknown>, { readonly kind: "done" }>): string {
  if (sent.kind !== "refused") return noAnswer;
  return sent.code === "epic_not_found" ? alreadyRemoved : sent.message;
}

type Parts = {
  readonly project: number;
  readonly requests: Pick<BoardRequests, "createEpic" | "renameEpic" | "removeEpic">;
  readonly epics: () => readonly EpicView[];
  readonly refresh: () => Promise<void>;
  readonly newIdentifier: () => string;
  readonly box: <Value>(value: Value) => Box<Value>;
};

export function createEpicsModel({ project, requests, epics, refresh, newIdentifier, box }: Parts) {
  const name = box("");
  const renaming = box<{ readonly id: number; readonly name: string } | null>(null);
  const removing = box<EpicView | null>(null);
  const problem = box("");
  const isSending = box(false);
  let earlier: { readonly name: string; readonly id: string } | null = null;

  function leave(): void {
    renaming.value = null;
    removing.value = null;
    problem.value = alreadyRemoved;
  }

  // The list can arrive before the answer to what the user asked, and then the answer says what happened.
  function follow(): boolean {
    const chosen = removing.value ?? renaming.value;
    if (isSending.value || !chosen || epics().some(({ id }) => id === chosen.id)) return false;
    leave();
    return true;
  }

  async function send(request: () => Promise<Sent<unknown>>, after: () => void): Promise<void> {
    if (isSending.value) return;
    isSending.value = true;
    problem.value = "";
    const sent = await request();
    await refresh();
    isSending.value = false;
    if (sent.kind === "done") return after();
    problem.value = problemOf(sent);
    if (sent.kind === "refused" && sent.code === "epic_not_found") return leave();
    follow();
  }

  return {
    name,
    renaming,
    removing,
    problem,
    isSending,
    follow,

    create: (): Promise<void> => {
      const next = earlier?.name === name.value ? earlier : { name: name.value, id: newIdentifier() };
      earlier = next;
      return send(
        () => requests.createEpic(project, next),
        () => {
          name.value = "";
          earlier = null;
        },
      );
    },

    startRename: ({ id, name: present }: EpicView): void => {
      renaming.value = { id, name: present };
      problem.value = "";
    },

    writeRename: (text: string): void => {
      if (renaming.value) renaming.value = { ...renaming.value, name: text };
    },

    cancelRename: (): void => {
      if (isSending.value) return;
      renaming.value = null;
      problem.value = "";
    },

    rename: (): Promise<void> => {
      const epic = renaming.value;
      if (!epic) return Promise.resolve();
      return send(
        () => requests.renameEpic(project, epic.id, { name: epic.name }),
        () => {
          renaming.value = null;
        },
      );
    },

    askRemoval: (epic: EpicView): void => {
      renaming.value = null;
      removing.value = epic;
      problem.value = "";
    },

    cancelRemoval: (): void => {
      removing.value = null;
      problem.value = "";
    },

    remove: (): Promise<void> => {
      const epic = removing.value;
      if (!epic) return Promise.resolve();
      return send(
        () => requests.removeEpic(project, epic.id),
        () => {
          removing.value = null;
        },
      );
    },
  };
}
