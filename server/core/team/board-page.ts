import type { ResultStore } from "../ports/results.ts";
import type { BoardStore, Caller, Card, CardChange, CardKey, CardLine } from "../ports/board.ts";
import type { BoardPageStore } from "../ports/board-page.ts";
import { type CardProposal, type CardRequest, createBoard, type EpicRequest } from "./board.ts";

export { cardKinds, places, priorities } from "../ports/board.ts";
export type { Card, CardChange, CardKey, CardLine, CardProposal, CardRequest, EpicRequest };

const user: Caller = { kind: "user" };

export function announced(store: BoardStore & ResultStore, onChange: () => void): BoardStore & ResultStore {
  const telling = <Value>(value: Value): Value => {
    onChange();
    return value;
  };
  return {
    ...store,
    create: (...given) => telling(store.create(...given)),
    change: (...given) => telling(store.change(...given)),
    comment: (...given) => telling(store.comment(...given)),
    changeEpic: (...given) => telling(store.changeEpic(...given)),
    putInEpic: (...given) => telling(store.putInEpic(...given)),
    startRun: (...given) => telling(store.startRun(...given)),
    cancelRun: (...given) => telling(store.cancelRun(...given)),
    giveResult: (...given) => telling(store.giveResult(...given)),
    answerRun: (...given) => telling(store.answerRun(...given)),
    setManager: (...given) => telling(store.setManager(...given)),
  };
}

export type BoardPageOptions = {
  readonly store: BoardStore;
  readonly pageStore: BoardPageStore;
  readonly projects: () => readonly { readonly id: number; readonly cardPrefix: string }[];
  readonly botsOf: (project: number) => readonly { readonly id: number }[];
  readonly now: () => number;
};

export type BoardPage = ReturnType<typeof createBoardPage>;

export function createBoardPage({ store, pageStore, projects, botsOf, now }: BoardPageOptions) {
  const board = createBoard(store, now);
  return {
    revision: (): string | null => {
      try {
        return pageStore.revision();
      } catch {
        return null;
      }
    },

    list: (project: number, doneShown: number) => {
      if (!projects().some(({ id }) => id === project)) return null;
      const lines = store.cards(project, {});
      const newest = pageStore.doneNewest(project);
      const byNumber = new Map(lines.map((line) => [line.number, line]));
      const done = newest.slice(0, doneShown).flatMap((number) => byNumber.get(number) ?? []);
      return { epics: store.epics(project), lines: [...lines.filter(({ place }) => place !== "done"), ...done], doneCount: newest.length, managers: store.managers(project) };
    },

    open: (key: CardKey): { readonly card: Card; readonly history: readonly CardChange[] } | null => {
      const card = store.card(key);
      return card && { card, history: store.history(key) };
    },

    labels: (keys: readonly string[]) => {
      const known = projects();
      return keys.flatMap((key) => {
        const [, prefix, number] = /^(.+)-([1-9]\d{0,14})$/.exec(key) ?? [];
        const project = known.find(({ cardPrefix }) => cardPrefix === prefix);
        const card = project && store.card({ project: project.id, number: Number(number) });
        return card ? [{ key, project: card.project, number: card.number, title: card.title, place: card.place }] : [];
      });
    },

    create: (proposal: CardProposal) => board.create(user, proposal),
    change: (key: CardKey, version: number, request: CardRequest) => board.change(user, key, version, request),
    changeEpic: (project: number, request: EpicRequest) => board.changeEpic(user, project, request),
    putInEpic: (key: CardKey, epic: number | null) => board.putInEpic(user, key, epic),
    comment: (key: CardKey, text: string) => board.comment(user, key, text),

    setManager: (project: number, bot: number, isManager: boolean): "changed" | "notFound" => (botsOf(project).some(({ id }) => id === bot) ? store.setManager(bot, isManager, now()) : "notFound"),
  };
}
