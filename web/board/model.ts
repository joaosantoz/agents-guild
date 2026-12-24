import type { BoardListAnswer, CardAnswer, CardDetailsView } from "../../contract/board.ts";
import { changesOf, type Draft, draftOf, type Field, type Fields, followed, seen, taken, touched, written } from "./draft.ts";
import type { BoardRequests, Sent } from "./requests.ts";

const doneShownFirst = 20;
const doneShownMore = 50;
const noAnswer = "The server didn't answer, so the app doesn't know if it was saved. Look at the card before you try again.";
const changedSince = "This card changed since you read it. Nothing was done. Look at it, and try again.";
const changedWhileWriting = "This card changed since you read it. Nothing was saved. Look at the present text, and save again to write yours over it.";

export type NewCard = Fields & { readonly bot: number | null };

export const emptyCard: NewCard = { title: "", details: "", doneWhen: "", priority: null, cardKind: null, bot: null };

type Written = { readonly content: string; readonly id: string };

type CardNotes = {
  readonly draft: Draft;
  readonly read: string;
  readonly comment: string;
  readonly sentComment: Written | null;
  readonly problem: string;
  readonly isSending: boolean;
};

export type Opened = CardAnswer & CardNotes & { readonly number: number; readonly isGone: boolean };

const textsOf = ({ title, details, doneWhen }: CardDetailsView) => JSON.stringify([title, details, doneWhen]);

const keyOf = (ofProject: number, number: number) => `${ofProject} ${number}`;

function problemOf(sent: Sent<unknown>, stale: string): string {
  if (sent.kind === "stale") return stale;
  if (sent.kind === "refused") return sent.message;
  return sent.kind === "noAnswer" ? noAnswer : "";
}

export type Box<Value> = { value: Value };

export type BoardModel = ReturnType<typeof createBoardModel>;

export function createBoardModel(requests: BoardRequests, newIdentifier: () => string, box: <Value>(value: Value) => Box<Value>) {
  const project = box<number | null>(null);
  const list = box<BoardListAnswer | null>(null);
  const listProblem = box("");
  const opened = box<Opened | null>(null);
  const openingNumber = box<number | null>(null);
  const newCard = box<NewCard>(emptyCard);
  const newProblem = box("");
  const isCreating = box(false);
  const kept = new Map<string, CardNotes>();
  const newCards = new Map<number, NewCard>();
  let doneShown = doneShownFirst;
  let listRead = 0;
  let cardRead = 0;
  let sentCard: Written | null = null;

  const isOpen = (ofProject: number, number: number) => project.value === ofProject && opened.value?.number === number;
  const notesOf = ({ draft, read, comment, sentComment, problem, isSending }: Opened): CardNotes => ({ draft, read, comment, sentComment, problem, isSending });

  function keep(ofProject: number): void {
    if (opened.value) kept.set(keyOf(ofProject, opened.value.number), notesOf(opened.value));
  }

  function change(ofProject: number, number: number, next: (notes: CardNotes) => Partial<CardNotes>): void {
    const current = opened.value;
    if (isOpen(ofProject, number) && current) {
      opened.value = { ...current, ...next(notesOf(current)) };
      return;
    }
    const notes = kept.get(keyOf(ofProject, number));
    if (notes) kept.set(keyOf(ofProject, number), { ...notes, ...next(notes) });
  }

  function arrived(ofProject: number, number: number, answer: CardAnswer): void {
    const current = isOpen(ofProject, number) ? opened.value : null;
    if (current && answer.card.version < current.card.version) return;
    const notes = current ? notesOf(current) : kept.get(keyOf(ofProject, number));
    const draft = notes ? followed(notes.draft, answer.card) : draftOf(answer.card);
    const read = current?.read ?? textsOf(answer.card);
    opened.value = { comment: "", sentComment: null, problem: "", isSending: false, ...notes, ...answer, draft, read, number, isGone: false };
  }

  async function readCard(ofProject: number, number: number): Promise<void> {
    cardRead += 1;
    const current = cardRead;
    const sent = await requests.card(ofProject, number);
    if (current !== cardRead || project.value !== ofProject || openingNumber.value !== number) return;
    if (sent.kind === "done") return arrived(ofProject, number, sent.answer);
    if (opened.value) opened.value = { ...opened.value, isGone: sent.kind === "refused" && sent.code === "card_not_found", problem: sent.kind === "refused" ? sent.message : "The card can't be read now." };
    if (!opened.value) {
      openingNumber.value = null;
      listProblem.value = sent.kind === "refused" ? sent.message : "The card can't be read now.";
    }
  }

  async function readList(): Promise<void> {
    const ofProject = project.value;
    if (ofProject === null) return;
    listRead += 1;
    const current = listRead;
    const sent = await requests.list(ofProject, doneShown);
    if (current !== listRead || project.value !== ofProject) return;
    listProblem.value = sent.kind === "done" ? "" : "The board can't be read now.";
    if (sent.kind === "done") list.value = sent.answer;
  }

  async function refresh(): Promise<void> {
    const [ofProject, number] = [project.value, openingNumber.value];
    await Promise.all([readList(), ofProject !== null && number !== null ? readCard(ofProject, number) : null]);
  }

  function close(): void {
    if (project.value !== null) keep(project.value);
    opened.value = null;
    openingNumber.value = null;
  }

  function show(next: number): Promise<void> {
    if (project.value === next) return refresh();
    close();
    if (project.value !== null) newCards.set(project.value, newCard.value);
    project.value = next;
    list.value = null;
    doneShown = doneShownFirst;
    newCard.value = newCards.get(next) ?? emptyCard;
    newProblem.value = "";
    return readList();
  }

  function open(number: number): Promise<void> {
    const ofProject = project.value;
    if (ofProject === null) return Promise.resolve();
    close();
    openingNumber.value = number;
    return readCard(ofProject, number);
  }

  async function send<Answer>(request: (ofProject: number, card: Opened) => Promise<Sent<Answer>>, after: (sent: Sent<Answer>, notes: CardNotes) => Partial<CardNotes>, takesAway = false): Promise<void> {
    const [ofProject, card] = [project.value, opened.value];
    if (ofProject === null || !card || card.isSending || card.isGone) return;
    change(ofProject, card.number, () => ({ isSending: true, problem: "" }));
    const sent = await request(ofProject, card);
    change(ofProject, card.number, (notes) => ({ ...after(sent, notes), isSending: false }));
    if (takesAway && sent.kind === "done" && isOpen(ofProject, card.number)) close();
    if (project.value === ofProject) await refresh();
  }

  return {
    project,
    list,
    listProblem,
    opened,
    newCard,
    newProblem,
    isCreating,
    needsReading: (): boolean => Boolean(opened.value && textsOf(opened.value.card) !== opened.value.read),
    hasChanges: (): boolean => Boolean(opened.value && touched(opened.value.draft).length),

    show,
    refresh,
    open,
    close,

    showMoreDone: (): Promise<void> => {
      doneShown += doneShownMore;
      return readList();
    },

    markRead: (): void => {
      if (opened.value) opened.value = { ...opened.value, read: textsOf(opened.value.card) };
    },

    write: <Name extends Field>(name: Name, value: Fields[Name]): void => {
      if (opened.value) opened.value = { ...opened.value, draft: written(opened.value.draft, name, value) };
    },

    useTheirs: (name: Field): void => {
      if (opened.value) opened.value = { ...opened.value, draft: taken(opened.value.draft, name, opened.value.card) };
    },

    writeComment: (text: string): void => {
      if (opened.value) opened.value = { ...opened.value, comment: text };
    },

    save: (): Promise<void> =>
      send(
        (ofProject, { number, draft }) => requests.act(ofProject, number, "edit", { version: draft.version, ...changesOf(draft) }),
        (sent, { draft }) => {
          if (sent.kind === "stale") return { draft: seen(draft, sent.card), problem: changedWhileWriting };
          const saved = sent.kind === "done" ? sent.answer.card : null;
          return saved ? { draft: draftOf(saved), read: textsOf(saved), problem: "" } : { problem: problemOf(sent, changedWhileWriting) };
        },
      ),

    act: (action: string, body: object = {}): Promise<void> => {
      const isUnread = action === "approve" && opened.value && textsOf(opened.value.card) !== opened.value.read;
      if (isUnread) return Promise.resolve();
      return send(
        (ofProject, { number, card }) => requests.act(ofProject, number, action, { ...body, version: card.version }),
        (sent) => ({ problem: problemOf(sent, changedSince) }),
        action === "remove",
      );
    },

    comment: (): Promise<void> =>
      send(
        (ofProject, { number, comment, sentComment }) => {
          const next = sentComment?.content === comment ? sentComment : { content: comment, id: newIdentifier() };
          change(ofProject, number, () => ({ sentComment: next }));
          return requests.comment(ofProject, number, { id: next.id, text: comment });
        },
        (sent, { comment }) => (sent.kind === "done" ? { comment: "", sentComment: null } : { comment, problem: problemOf(sent, changedSince) }),
      ),

    create: async (): Promise<boolean> => {
      const [ofProject, fields] = [project.value, newCard.value];
      if (ofProject === null || isCreating.value) return false;
      isCreating.value = true;
      newProblem.value = "";
      const content = JSON.stringify(fields);
      sentCard = sentCard?.content === content ? sentCard : { content, id: newIdentifier() };
      const sent = await requests.create(ofProject, { id: sentCard.id, ...fields });
      isCreating.value = false;
      if (project.value !== ofProject) return false;
      if (sent.kind === "done") {
        newCard.value = emptyCard;
        sentCard = null;
      } else newProblem.value = problemOf(sent, changedSince);
      await readList();
      return sent.kind === "done";
    },

    setManager: async (bot: number, isManager: boolean): Promise<void> => {
      const ofProject = project.value;
      if (ofProject === null) return;
      const sent = await requests.setManager(ofProject, bot, isManager);
      await readList();
      if (sent.kind !== "done" && project.value === ofProject) listProblem.value = problemOf(sent, changedSince);
    },
  };
}
