import type { ResultStore } from "../ports/results.ts";
import type { BoardStore, Caller, Card, CardChange, CardKey, CardLine, LineKey } from "../ports/board.ts";
import type { OperatorChange } from "../ports/bot-orders.ts";
import type { StarterChange } from "../ports/bot-starts.ts";
import type { BoardPageStore, DoneCard } from "../ports/board-page.ts";
import type { CheckRunner } from "../ports/checks.ts";
import type { SavedWork, WorkStore } from "../ports/works.ts";
import { startLimitsOf } from "./bot-starts.ts";
import { createResults } from "./run-results.ts";
import type { AnswerRequest } from "./run-results.ts";
import type { CardWaits } from "./card-waits.ts";
import { createRuns, type StartRequest } from "./run-start.ts";
import { lineOfWork, stateOfRun, type TurnSight, type ViewOfBackground, workOf } from "./run-work.ts";
import type { RecordedApproval } from "../ports/user-approvals.ts";
import { shownFiles } from "./card-conflicts.ts";
import { checksOf, type PullRequestWatch } from "./pull-request-watch.ts";
import { openPullRequests } from "./pull-requests.ts";
import { type CardProposal, type CardRequest, createBoard, type EpicRequest } from "./board.ts";

export { cardKinds, places, priorities, changeSources } from "../ports/board.ts";
export type { Card, CardChange, CardKey, LineKey, CardLine, CardProposal, CardRequest, EpicRequest };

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
    tellPullRequest: (...given) => telling(store.tellPullRequest(...given)),
    changeEpic: (...given) => telling(store.changeEpic(...given)),
    putInEpic: (...given) => telling(store.putInEpic(...given)),
    startRun: (...given) => telling(store.startRun(...given)),
    cancelRun: (...given) => telling(store.cancelRun(...given)),
    giveResult: (...given) => telling(store.giveResult(...given)),
    closeAnswered: (...given) => telling(store.closeAnswered(...given)),
    answerRun: (...given) => telling(store.answerRun(...given)),
    startRunAsBot: (...given) => telling(store.startRunAsBot(...given)),
    setStarter: (...given) => telling(store.setStarter(...given)),
    setOperator: (...given) => telling(store.setOperator(...given)),
    setOrganizer: (...given) => telling(store.setOrganizer(...given)),
    setModelChanger: (...given) => telling(store.setModelChanger(...given)),
    setRecorder: (...given) => telling(store.setRecorder(...given)),
    recordApproval: (...given) => telling(store.recordApproval(...given)),
    setManager: (...given) => telling(store.setManager(...given)),
  };
}

export type BoardPageOptions = {
  readonly store: BoardStore & ResultStore;
  readonly team: string;
  readonly works: WorkStore;
  readonly waits: Pick<CardWaits, "open">;
  readonly viewOf: ViewOfBackground;
  // Without it, only the turns that a message of the app began are known.
  readonly isInTurn?: TurnSight["isInTurn"];
  // Tells the queue about a new message, or about one that no longer waits.
  readonly onMessage: () => void;
  readonly identityOf: (folder: string) => string | null;
  readonly command: Pick<CheckRunner, "path" | "limitMilliseconds">;
  readonly pageStore: BoardPageStore;
  // Without it, the app reads nothing on GitHub.
  readonly pullRequests?: Pick<PullRequestWatch, "seen"> | null;
  readonly projects: () => readonly { readonly id: number; readonly cardPrefix: string }[];
  readonly botsOf: (project: number) => readonly { readonly id: number }[];
  readonly now: () => number;
};

const botsOfRecord = ({ recordedBy, question }: RecordedApproval): readonly number[] => [recordedBy, ...(question?.author.kind === "bot" ? [question.author.bot] : [])];

function botsIn(history: readonly CardChange[], waitsFor: ReturnType<CardWaits["open"]>["waitsFor"]): readonly number[] {
  const ofHistory = history.flatMap(({ author, field, previous, value, runBot, startedBy, reviewer }) => [
    ...(author.kind === "bot" ? [author.bot] : []),
    ...(field === "bot" ? [previous, value].flatMap((bot) => (bot === null ? [] : [Number(bot)])) : []),
    ...[runBot, startedBy, reviewer].flatMap((bot) => bot ?? []),
  ]);
  return [...new Set([...ofHistory, ...waitsFor.flatMap((card) => (card.state === "toConfirm" ? [card.doneBy] : []))])];
}

export type BoardPage = ReturnType<typeof createBoardPage>;

export function createBoardPage({ store, team, works, waits, viewOf, isInTurn = () => false, onMessage, identityOf, command, pageStore, pullRequests: watched = null, projects, botsOf, now }: BoardPageOptions) {
  const board = createBoard(store, now);
  const runs = createRuns(store, now, identityOf, team);
  const { answer } = createResults({ store, team, hasReceipts: () => false, newReceipt: () => "", now });

  const sight = { path: command.path, limitMilliseconds: command.limitMilliseconds, oldProcesses: works.oldProcesses };
  const workNow = (saved: SavedWork) => workOf(saved, viewOf, sight, { isInTurn, now });

  function toldQueue<Value>(value: Value): Value {
    onMessage();
    return value;
  }

  // What the bots do in the background, their reminders and their turns change the work of a card without a write in its tables.
  const openWorks = () =>
    works.works("open").map((saved) => {
      const work = workNow(saved);
      const state = work.kind === "afterFailedCheck" ? work.now : work;
      return `${work.run} ${work.kind} ${state.kind}${state.kind === "inBackground" ? JSON.stringify(state.works) : ""}${"comesBackAtMilliseconds" in state ? ` ${state.comesBackAtMilliseconds}` : ""}${"written" in state && state.written ? ` ${state.written.message} ${state.written.state}` : ""}`;
    });

  // In the order of the numbers. A card that isn't in Done anymore is left out.
  function doneLines(project: number, numbers: readonly number[]): readonly CardLine[] {
    const inDone = new Map(store.cards(project, { place: "done", numbers }).map((line) => [line.number, line]));
    return numbers.flatMap((number) => inDone.get(number) ?? []);
  }

  function withWork(project: number, lines: readonly CardLine[]) {
    const ofCard = new Map(works.works({ project, cards: lines.map(({ number }) => number) }).map((saved) => [saved.card, lineOfWork(workNow(saved))]));
    const withCheck = new Set(works.doneWithCheck(project));
    const lineOf = (number: number) => ofCard.get(number) ?? (withCheck.has(number) ? ({ kind: "doneWithoutCheck" } as const) : null);
    return lines.map((line) => ({ ...line, work: lineOf(line.number) }));
  }

  return {
    revision: (): string | null => {
      try {
        return [pageStore.revision(), ...openWorks()].join(" ");
      } catch {
        return null;
      }
    },

    list: (project: number, doneShown: number) => {
      if (!projects().some(({ id }) => id === project)) return null;
      const newest = pageStore.doneNewest(project, doneShown);
      const lines = [...store.cards(project, { isDone: false }), ...doneLines(project, newest.numbers)];
      return { nowMilliseconds: now(), epics: store.epics(project), lines: withWork(project, lines), doneCount: newest.count, managers: store.managers(project) };
    },

    runStates: (bot: number, asked: readonly number[]) => ({ nowMilliseconds: now(), runs: works.runs(bot, asked).map((saved) => stateOfRun(saved, workNow(saved))) }),

    // "matchesOf" gives the rule of the filter for the prefix of the project.
    filterDone: (project: number, shown: number, matchesOf: (prefix: string) => (card: DoneCard) => boolean) => {
      const known = projects().find(({ id }) => id === project);
      if (!known) return null;
      const cards = pageStore.doneCards(project);
      const matching = cards.filter(matchesOf(known.cardPrefix));
      const lines = withWork(project, doneLines(project, matching.slice(0, shown).map(({ number }) => number)));
      return { nowMilliseconds: now(), lines, matchCount: matching.length, doneCount: cards.length };
    },

    open: (key: CardKey) => {
      const card = store.card(key);
      if (!card) return null;
      const [saved] = works.works({ project: key.project, cards: [key.number] });
      const [history, waiting] = [store.history(key), waits.open(key)];
      const removedBots = pageStore.removedBots([...botsIn(history, waiting.waitsFor), ...[card.approval?.recorded, card.waitingApproval].flatMap((record) => (record ? botsOfRecord(record) : []))]);
      const pullRequests = openPullRequests(history).map((each) => ({ ...each, checks: checksOf(watched, each.link) }));
      const conflicts = store.conflictsOf(key).map(({ files, ...conflict }) => ({ ...conflict, files: shownFiles(files).shown, more: shownFiles(files).more }));
      return { card, history, ...(pullRequests.length > 0 && { pullRequests }), ...(conflicts.length > 0 && { conflicts }), work: saved ? workNow(saved) : null, ...waiting, nowMilliseconds: now(), ...(removedBots.length > 0 && { removedBots }) };
    },

    start: (key: CardKey, request: StartRequest) => toldQueue(runs.start(key, request)),
    cancel: (key: CardKey, run: number) => toldQueue(runs.cancel(key, run)),
    answer: (key: CardKey, run: number, request: AnswerRequest) => toldQueue(answer(key, run, request)),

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
    // A card that gets to Done can start others.
    change: (key: CardKey, version: number, request: CardRequest) => toldQueue(board.change(user, key, version, request)),
    changeEpic: (project: number, request: EpicRequest) => board.changeEpic(user, project, request),
    putInEpic: (key: CardKey, epic: number | null) => board.putInEpic(user, key, epic),
    comment: (key: CardKey, text: string) => board.comment(user, key, text),

    setStarter: (project: number, bot: number, isStarter: boolean): StarterChange => (botsOf(project).some(({ id }) => id === bot) ? toldQueue(store.setStarter(bot, isStarter, now())) : { kind: "notFound" }),
    permissions: (bot: number) => {
      const saved = store.permissions(bot);
      return saved && { isManager: saved.isManager, isStarter: saved.isStarter, isOperator: saved.isOperator, isOrganizer: saved.isOrganizer, isModelChanger: saved.isModelChanger, isRecorder: saved.isRecorder, lastOrder: saved.lastOrder, starts: { ...startLimitsOf(saved), waiting: saved.waiting, running: saved.openStarts - saved.waiting } };
    },
    setOperator: (project: number, bot: number, isOperator: boolean): OperatorChange => (botsOf(project).some(({ id }) => id === bot) ? store.setOperator(bot, isOperator, now()) : "notFound"),
    setOrganizer: (project: number, bot: number, isOrganizer: boolean): OperatorChange => (botsOf(project).some(({ id }) => id === bot) ? store.setOrganizer(bot, isOrganizer, now()) : "notFound"),
    setModelChanger: (project: number, bot: number, isModelChanger: boolean): OperatorChange => (botsOf(project).some(({ id }) => id === bot) ? store.setModelChanger(bot, isModelChanger, now()) : "notFound"),
    setRecorder: (project: number, bot: number, isRecorder: boolean): OperatorChange => (botsOf(project).some(({ id }) => id === bot) ? store.setRecorder(bot, isRecorder, now()) : "notFound"),
    setManager: (project: number, bot: number, isManager: boolean): "changed" | "notFound" => (botsOf(project).some(({ id }) => id === bot) ? store.setManager(bot, isManager, now()) : "notFound"),
  };
}
