import { everything, type Filter } from "../../contract/board-filter.ts";
import type { BoardListAnswer, CardAnswer, CardChangeView, CardDetailsView, CardLabel, CardLineView, ChangeWaitRequest, ConfirmDoneRequest, WaitedCardView } from "../../contract/board.ts";
import type { CheckAnswer, RemoveCheckRequest, RunCheckRequest, SaveCheckRequest, StopCheckRequest } from "../../contract/checks.ts";
import type { AnswerRunRequest, CancelRunRequest, StartCardRequest } from "../../contract/work.ts";
import { alreadyAnswered, isClosedQuestion } from "./already-answered.ts";
import { type CheckReading, nextCheck } from "./check-text.ts";
import { changesOf, type Draft, draftOf, type Field, type Fields, followed, seen, taken, touched, written } from "./draft.ts";
import { isFiltering } from "./filter.ts";
import { type Move, movedIn } from "./moves.ts";
import type { BoardRequests, Sent } from "./requests.ts";
import type { CardText, NewCardText } from "../kept-texts.ts";
import { afterTime, createSaving, isBeingSaved, lostText, type Saving, type SavingStep } from "../saving.ts";
import { waitRefusal } from "./wait-list.ts";
import { canCancel, questionOf, type Step } from "./work.ts";

const doneShownFirst = 20;
const doneShownMore = 50;
const foundAtATime = 20;
const longestLook = 10_000;
const doneToWaitFor = 50;
const noAnswer = "The server didn't answer, so the app doesn't know if it was saved. Look at the card before you try again.";
const changedSince = "This card changed since you read it. Nothing was done. Look at it, and try again.";
const otherChanged = "The other card changed since you read it. Nothing was confirmed. Look at it, and try again.";
const changedWhileWriting = "This card changed since you read it. Nothing was saved. Look at the present text, and save again to write yours over it.";
const checkChanged = "The Check changed. Read it and start again.";
const notKnownIfStopped = "The server didn't answer, so the app doesn't know if the Check stopped. Look at the card before you try again.";
const chooseAnotherEpic = "This epic was removed. Choose another one, or create the card without an epic.";
const noEpicLeft = "This epic was removed. You can create the card without an epic.";

export type NewCard = Fields & { readonly bot: number | null; readonly epic: number | null };

export const emptyCard: NewCard = { title: "", details: "", doneWhen: "", priority: null, cardKind: null, bot: null, epic: null };

type Written = { readonly content: string; readonly id: string };
export type KeptField = Field | "comment" | "answer" | "reason" | "missing";

// Where the page keeps what was written in a card, so it is there after the server restarts.
export type CardTexts = { readonly read: (project: number, number: number) => CardText | null; readonly keep: (project: number, number: number, text: CardText | null) => void; readonly now: () => number };
const noTexts: CardTexts = { read: () => null, keep: () => {}, now: () => 0 };

// The card that is being created in each project.
export type NewCardTexts = { readonly read: (project: number) => NewCardText | null; readonly keep: (project: number, text: NewCardText | null) => void; readonly now: () => number };
const noNewTexts: NewCardTexts = { read: () => null, keep: () => {}, now: () => 0 };
// "cameBackAt" is when the user wrote it last, if it came from the browser.
type NewNotes = { readonly card: NewCard; readonly writtenAt: number; readonly cameBackAt: number | null };
const noNewCard: NewNotes = { card: emptyCard, writtenAt: 0, cameBackAt: null };

const isWrittenCard = ({ title, details, doneWhen, ...choices }: NewCard): boolean => Boolean([title, details, doneWhen].some((text) => text.trim()) || Object.values(choices).some((choice) => choice !== null));

type CardNotes = {
  readonly draft: Draft;
  readonly read: string;
  readonly comment: string;
  readonly reason: string;
  readonly sentComment: Written | null;
  readonly commentStep: SavingStep;
  // The question is the one that was open when the text was written.
  readonly answer: { readonly text: string; readonly question: string | null };
  readonly missing: string;
  readonly isSendingBack: boolean;
  // The card that is being added to the ones that this card waits for.
  readonly wait: { readonly text: string; readonly problem: string };
  readonly sentToBot: Written | null;
  readonly problem: string;
  readonly isSending: boolean;
  readonly writtenAt: Readonly<Partial<Record<KeptField, number>>>;
  // The fields whose text came from the browser, after the page was opened again.
  readonly cameBack: readonly KeptField[];
};

export type Opened = CardAnswer & CardNotes & { readonly check: CheckReading; readonly number: number; readonly lastReadChange: number; readonly isGone: boolean; readonly readProblem: string };

const nothingWritten = { comment: "", reason: "", sentComment: null, commentStep: "none", answer: { text: "", question: null }, missing: "", isSendingBack: false, wait: { text: "", problem: "" }, sentToBot: null, problem: "", isSending: false, writtenAt: {}, cameBack: [] } as const;

const lastChangeOf = (history: readonly CardChangeView[]) => Math.max(0, ...history.filter(({ source }) => source === "change").map(({ id }) => id));
const textsOf = ({ title, details, doneWhen }: CardDetailsView) => JSON.stringify([title, details, doneWhen]);
const hasTextChanges = (draft: Draft) => touched(draft).some((name) => name === "title" || name === "details" || name === "doneWhen");

export const hasWritten = ({ draft, comment, reason, answer, wait, missing, isSending }: Opened): boolean => isSending || touched(draft).length > 0 || [comment, reason, answer.text, wait.text, missing].some((text) => text.trim());

const isStillWritten = ({ draft, comment, reason, missing, answer }: CardNotes, name: KeptField): boolean => {
  if (name === "comment" || name === "reason" || name === "missing") return { comment, reason, missing }[name] !== "";
  return name === "answer" ? answer.text !== "" : touched(draft).includes(name);
};

function keptOf(notes: CardNotes): CardText | null {
  const { draft, comment, reason, missing, sentComment, answer, sentToBot, writtenAt } = notes;
  const isTouched = touched(draft).length > 0;
  return isTouched || [comment, reason, missing, answer.text].some((text) => text.trim()) ? { draft: isTouched ? draft : null, comment, reason, missing, sentComment, answer, sentToBot, writtenAt } : null;
}

const keyOf = (ofProject: number, number: number) => `${ofProject} ${number}`;

function problemOf(sent: Sent<unknown>, stale: string): string {
  if (sent.kind === "stale") return stale;
  if (sent.kind === "refused") return sent.message;
  return sent.kind === "noAnswer" ? noAnswer : "";
}

const problemWithCheck = (sent: Sent<unknown>): string => (sent.kind === "refused" && sent.code === "check_changed" ? checkChanged : problemOf(sent, changedSince));

// What the filter finds in the whole column of Done, also in the cards that the list doesn't have. `matchCount` is null until the first answer.
export type FoundInDone = { readonly isLooking: boolean; readonly matchCount: number | null; readonly problem: string };
const nothingSought: FoundInDone = { isLooking: false, matchCount: null, problem: "" };
const doneNotRead = "The older cards of Done can't be read now.";

export type Box<Value> = { value: Value };

export type BoardModel = ReturnType<typeof createBoardModel>;

const alwaysLast = () => true;
const nothingToStop = (): void => {};

const longestReading = 5000;

export function createBoardModel(requests: BoardRequests, newIdentifier: () => string, box: <Value>(value: Value) => Box<Value>, after = afterTime, texts = noTexts, newTexts = noNewTexts) {
  const project = box<number | null>(null);
  const list = box<BoardListAnswer | null>(null);
  const listProblem = box("");
  const shownCard = box<Opened | null>(null);
  // Every change of an open card comes here, so no text that was sent stays kept, and none that was written is left out.
  const opened = {
    get value(): Opened | null {
      return shownCard.value;
    },
    set value(next: Opened | null) {
      shownCard.value = next && { ...next, cameBack: next.cameBack.filter((name) => isStillWritten(next, name)) };
      if (next && project.value !== null) texts.keep(project.value, next.number, keptOf(next));
    },
  };
  // Why the last card that was asked for didn't open.
  const openProblem = box<"gone" | "unread" | null>(null);
  const openingNumber = box<number | null>(null);
  const shownNew = box<NewNotes>(noNewCard);
  const newCard = {
    get value(): NewCard {
      return shownNew.value.card;
    },
    set value(card: NewCard) {
      const writtenAt = newTexts.now();
      shownNew.value = { card, writtenAt, cameBackAt: shownNew.value.cameBackAt === null || !isWrittenCard(card) ? null : writtenAt };
      if (project.value !== null) keepNew(project.value);
    },
  };
  const newProblem = box("");
  const isCreating = box(false);
  const moveProblem = box("");
  const labels = box<ReadonlyMap<string, CardLabel>>(new Map());
  let isMoving = false;
  // The list of the server, and the card that was let go in a new place before the server answered.
  let ofServer: BoardListAnswer | null = null;
  let ahead: { readonly number: number; readonly version: number; readonly target: Move } | null = null;
  let labelRead = 0;
  const kept = new Map<string, CardNotes>();
  const newCards = new Map<number, NewNotes>();
  let doneShown = doneShownFirst;
  const foundInDone = box<FoundInDone>(nothingSought);
  let filter = everything;
  let foundShown = foundAtATime;
  let foundLines: readonly CardLineView[] = [];
  let foundRead = 0;
  let stopLooking = nothingToStop;
  let listRead = 0;
  let newestListRead = Promise.resolve();
  let cardRead = 0;
  let newestCardRead = Promise.resolve();
  let isLast = alwaysLast;
  const sentCards = new Map<number, Written>();
  const savings = new Map<string, Saving>();

  const isOpen = (ofProject: number, number: number) => project.value === ofProject && opened.value?.number === number;
  const notesOf = ({ draft, read, comment, reason, sentComment, commentStep, answer, missing, isSendingBack, wait, sentToBot, problem, isSending, writtenAt, cameBack }: Opened): CardNotes => ({ draft, read, comment, reason, sentComment, commentStep, answer, missing, isSendingBack, wait, sentToBot, problem, isSending, writtenAt, cameBack });
  const wroteNow = (notes: CardNotes, name: KeptField): Pick<CardNotes, "writtenAt"> => ({ writtenAt: { ...notes.writtenAt, [name]: texts.now() } });

  function keepNew(ofProject: number): void {
    const { card, writtenAt } = shownNew.value;
    newTexts.keep(ofProject, isWrittenCard(card) ? { ...card, sent: sentCards.get(ofProject) ?? null, writtenAt } : null);
  }

  function newBroughtBack(ofProject: number): NewNotes {
    const text = newTexts.read(ofProject);
    if (!text) return noNewCard;
    const { sent, writtenAt, ...card } = text;
    if (sent) sentCards.set(ofProject, sent);
    return { card, writtenAt, cameBackAt: writtenAt };
  }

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
    if (!notes) return;
    const changed = { ...notes, ...next(notes) };
    kept.set(keyOf(ofProject, number), changed);
    texts.keep(ofProject, number, keptOf(changed));
  }

  function broughtBack(ofProject: number, number: number, card: CardDetailsView): CardNotes | undefined {
    const text = texts.read(ofProject, number);
    if (!text) return undefined;
    const notes = { ...nothingWritten, ...text, draft: text.draft ?? draftOf(card), read: textsOf(card) };
    return { ...notes, isSendingBack: text.missing.trim() !== "", cameBack: [...touched(notes.draft), "comment", "answer", "reason", "missing"] };
  }

  function arrived(ofProject: number, number: number, answer: CardAnswer, check: CheckReading): void {
    const current = isOpen(ofProject, number) ? opened.value : null;
    if (current && answer.card.version < current.card.version) return;
    const notes = current ? notesOf(current) : (kept.get(keyOf(ofProject, number)) ?? broughtBack(ofProject, number, answer.card));
    const draft = notes ? followed(notes.draft, answer.card) : draftOf(answer.card);
    const read = current?.read ?? textsOf(answer.card);
    const lastReadChange = current?.lastReadChange ?? lastChangeOf(answer.history);
    opened.value = { ...nothingWritten, ...notes, ...answer, check, draft, read, lastReadChange, number, isGone: false, readProblem: "" };
  }

  function readCard(ofProject: number, number: number): Promise<void> {
    newestCardRead = askForCard(ofProject, number);
    return newestCardRead;
  }

  async function askForCard(ofProject: number, number: number): Promise<void> {
    cardRead += 1;
    const current = cardRead;
    const [sent, check] = await Promise.all([requests.card(ofProject, number), requests.check(ofProject, number)]);
    if (project.value !== ofProject || openingNumber.value !== number) return;
    if (current !== cardRead) return newestCardRead;
    if (!opened.value && !isLast()) {
      openingNumber.value = null;
      return;
    }
    if (sent.kind === "done") return arrived(ofProject, number, sent.answer, check.kind === "done" ? { kind: "read", ...check.answer } : { kind: "notRead" });
    if (opened.value) opened.value = { ...opened.value, isGone: sent.kind === "refused" && sent.code === "card_not_found", readProblem: sent.kind === "refused" ? sent.message : "The card can't be read now." };
    if (!opened.value) {
      openingNumber.value = null;
      openProblem.value = sent.kind === "refused" && sent.code === "card_not_found" ? "gone" : "unread";
    }
  }

  // Who waits for a read finds the newest list or card: a read that a newer one replaced ends together with it.
  function readList(): Promise<void> {
    newestListRead = askForList();
    return newestListRead;
  }

  async function askForList(): Promise<void> {
    const ofProject = project.value;
    if (ofProject === null) return;
    listRead += 1;
    const current = listRead;
    const sent = await requests.list(ofProject, doneShown);
    if (project.value !== ofProject) return;
    if (current !== listRead) return newestListRead;
    listProblem.value = sent.kind === "done" ? "" : "The board can't be read now.";
    if (sent.kind !== "done") return;
    ofServer = sent.answer;
    showList();
  }

  function showList(): void {
    if (ofServer) list.value = withAhead(withFound(ofServer));
  }

  // The list has the newest cards of Done, so the found ones that it doesn't have come after them.
  function withFound(answer: BoardListAnswer): BoardListAnswer {
    const known = new Set(answer.lines.map(({ number }) => number));
    const older = foundLines.filter(({ number }) => !known.has(number));
    return older.length ? { ...answer, lines: [...answer.lines, ...older] } : answer;
  }

  async function lookInDone(): Promise<void> {
    const ofProject = project.value;
    if (ofProject === null || !isFiltering(filter)) return;
    foundRead += 1;
    const current = foundRead;
    stopLooking();
    // An answer that comes after this still counts.
    stopLooking = after(longestLook, () => (foundInDone.value = { ...foundInDone.value, isLooking: false, problem: doneNotRead }));
    const sent = await requests.foundInDone(ofProject, filter, foundShown);
    if (current !== foundRead) return;
    stopLooking();
    if (sent.kind !== "done") {
      foundInDone.value = { ...foundInDone.value, isLooking: false, problem: doneNotRead };
      return;
    }
    foundLines = sent.answer.lines;
    foundInDone.value = { isLooking: false, matchCount: sent.answer.matchCount, problem: "" };
    showList();
  }

  function filterDone(next: Filter): Promise<void> {
    foundRead += 1;
    stopLooking();
    filter = next;
    foundShown = foundAtATime;
    foundLines = [];
    foundInDone.value = isFiltering(next) ? { ...nothingSought, isLooking: true } : nothingSought;
    showList();
    return lookInDone();
  }

  // Once the server has moved the card, or anybody changed it, its version is another one.
  function withAhead(answer: BoardListAnswer): BoardListAnswer {
    return ahead && answer.lines.some(({ number, version }) => number === ahead?.number && version === ahead.version) ? movedIn(answer, ahead.number, ahead.target) : answer;
  }

  async function refresh(): Promise<void> {
    const [ofProject, number] = [project.value, openingNumber.value];
    void lookInDone();
    await Promise.all([readList(), ofProject !== null && number !== null ? readCard(ofProject, number) : null]);
  }

  function close(): void {
    if (project.value !== null) keep(project.value);
    opened.value = null;
    openingNumber.value = null;
  }

  function changeTo(next: number): void {
    close();
    if (project.value !== null) newCards.set(project.value, shownNew.value);
    project.value = next;
    list.value = null;
    ofServer = null;
    void filterDone(everything);
    ahead = null;
    moveProblem.value = "";
    doneShown = doneShownFirst;
    shownNew.value = newCards.get(next) ?? newBroughtBack(next);
    newProblem.value = "";
  }

  function show(next: number): Promise<void> {
    if (project.value !== next) changeTo(next);
    return refresh();
  }

  function open(number: number, isLastChoice = alwaysLast): Promise<void> {
    const ofProject = project.value;
    if (ofProject === null) return Promise.resolve();
    close();
    openingNumber.value = number;
    openProblem.value = null;
    isLast = isLastChoice;
    return readCard(ofProject, number);
  }

  // "held" is the version that the hand let go: the card is in its new place at once, and the server refuses it when the card changed.
  async function move(number: number, target: Move, held: number | null = null): Promise<void> {
    const ofProject = project.value;
    const line = list.value?.lines.find((other) => other.number === number);
    if (ofProject === null || !line || isMoving) return;
    isMoving = true;
    moveProblem.value = "";
    const version = held ?? line.version;
    if (held !== null && list.value) {
      ahead = { number, version, target };
      list.value = withAhead(list.value);
    }
    const sent = await requests.act(ofProject, number, "move", { version, ...target });
    if (project.value === ofProject) {
      moveProblem.value = problemOf(sent, changedSince);
      ahead = null;
      const before = ofServer;
      await refresh();
      // Without an answer nobody knows if it moved. When the board can't be read either, it shows what the server said last.
      if (sent.kind !== "done" && project.value === ofProject && ofServer === before) showList();
    }
    isMoving = false;
  }

  async function readLabels(keys: readonly string[]): Promise<void> {
    labelRead += 1;
    const current = labelRead;
    const sent = keys.length ? await requests.labels(keys) : null;
    if (current !== labelRead) return;
    if (!sent) labels.value = new Map();
    else if (sent.kind === "done") labels.value = new Map(sent.answer.labels.map((label) => [label.key, label]));
  }

  // The request can stay without an answer, and the buttons can't wait for it forever.
  async function endOf(reading: Promise<void>): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>();
    const stop = after(longestReading, resolve);
    await Promise.race([reading, promise]);
    stop();
  }

  async function send<Answer>(request: (ofProject: number, card: Opened) => Promise<Sent<Answer>>, changed: (sent: Sent<Answer>, notes: CardNotes, card: CardDetailsView) => Partial<CardNotes>, takesAway = false): Promise<void> {
    const [ofProject, card] = [project.value, opened.value];
    if (ofProject === null || !card || card.isSending || card.isGone) return;
    change(ofProject, card.number, () => ({ isSending: true, problem: "" }));
    const sent = await request(ofProject, card);
    // The page still has the version from before the change, and with it the server would refuse the next button.
    const isOld = sent.kind === "done" && !takesAway && project.value === ofProject && openingNumber.value === card.number;
    change(ofProject, card.number, (notes) => ({ ...changed(sent, notes, card.card), isSending: isOld }));
    if (takesAway && sent.kind === "done" && isOpen(ofProject, card.number)) close();
    if (project.value !== ofProject) return;
    const reading = refresh();
    if (isOld) {
      await endOf(newestCardRead);
      change(ofProject, card.number, () => ({ isSending: false }));
    }
    await reading;
  }

  function note(notes: Partial<CardNotes>): void {
    if (opened.value) opened.value = { ...opened.value, ...notes };
  }

  function savingOf(ofProject: number, number: number): Saving {
    const key = keyOf(ofProject, number);
    const saving = savings.get(key) ?? createSaving((commentStep) => change(ofProject, number, (notes) => ({ commentStep, ...(commentStep === "lost" && isBeingSaved(notes.commentStep) && { isSending: false }) })), after);
    savings.set(key, saving);
    return saving;
  }

  // A request that had no answer goes again with the same identifier, so the server does it once.
  function identified(ofProject: number, number: number, body: object, earlier: Written | null): string {
    const content = JSON.stringify(body);
    const next = earlier?.content === content ? earlier : { content, id: newIdentifier() };
    change(ofProject, number, () => ({ sentToBot: next }));
    return next.id;
  }

  const newComments = (): readonly CardChangeView[] => (opened.value?.history ?? []).filter(({ source, id, field, author }) => source === "change" && field === "comment" && author.kind !== "user" && id > (opened.value?.lastReadChange ?? 0));
  const needsReading = (): boolean => Boolean(opened.value && textsOf(opened.value.card) !== opened.value.read);
  const hasUnsavedText = (): boolean => Boolean(opened.value && hasTextChanges(opened.value.draft));

  function startHeldBy(): string | null {
    if (opened.value?.comment.trim()) return "Add or clear your comment first.";
    return hasUnsavedText() ? "Save or drop your changes before you start." : null;
  }

  return {
    project,
    list,
    listProblem,
    opened,
    openProblem,
    newCard,
    newCameBackAt: (): number | null => shownNew.value.cameBackAt,
    newProblem,
    isCreating,
    moveProblem,
    labels,
    move,
    readLabels,

    follow: async (ofProject: number, number: number, isLastChoice?: () => boolean): Promise<void> => {
      if (project.value !== ofProject) changeTo(ofProject);
      void readList();
      await open(number, isLastChoice);
    },
    needsReading,
    newComments,
    startHeldBy,
    hasChanges: (): boolean => Boolean(opened.value && touched(opened.value.draft).length),
    hasUnsavedText,

    dropChanges: (): void => {
      if (opened.value) opened.value = { ...opened.value, draft: draftOf(opened.value.card) };
    },

    writeReason: (reason: string): void => {
      if (opened.value) opened.value = { ...opened.value, ...wroteNow(opened.value, "reason"), reason };
    },

    show,
    refresh,
    isMoving: (): boolean => isMoving,
    open,
    close,

    foundInDone,
    filterDone,
    lookAgainInDone: (): Promise<void> => {
      foundInDone.value = { ...foundInDone.value, isLooking: true, problem: "" };
      return lookInDone();
    },

    // `onPage` is how many cards of Done match the filter now. The list can have more of them than the server was asked for.
    showMoreDone: (onPage = 0): Promise<void> => {
      if (isFiltering(filter)) {
        foundShown = Math.max(foundShown, onPage) + foundAtATime;
        return lookInDone();
      }
      doneShown += doneShownMore;
      return readList();
    },

    // For a card that the filter can hide. False when the list has nothing older, or can't be read.
    readOlderDone: async (): Promise<boolean> => {
      const before = ofServer?.lines.length ?? 0;
      doneShown += doneShownMore;
      await readList();
      return (ofServer?.lines.length ?? 0) > before;
    },

    markRead: (): void => {
      if (opened.value) opened.value = { ...opened.value, read: textsOf(opened.value.card) };
    },

    markCommentsRead: (): void => {
      if (opened.value) opened.value = { ...opened.value, lastReadChange: lastChangeOf(opened.value.history) };
    },

    writeAnswer: (text: string): void => note({ ...(opened.value && wroteNow(opened.value, "answer")), answer: { text, question: questionOf(opened.value?.work ?? null)?.key ?? opened.value?.answer.question ?? null } }),
    writeMissing: (missing: string): void => note({ ...(opened.value && wroteNow(opened.value, "missing")), missing }),
    sendBack: (isSendingBack: boolean): void => note({ isSendingBack }),

    start: (step: Step): Promise<void> => {
      const missing = step === "Send back" ? (opened.value?.missing ?? "") : null;
      const next = nextCheck(opened.value?.check ?? { kind: "notRead" });
      if (needsReading() || newComments().length || startHeldBy() || missing?.trim() === "" || next.kind === "notRead" || next.kind === "notConfirmed") return Promise.resolve();
      return send(
        (ofProject, { number, card, history, sentToBot }) => {
          const last = history.at(-1);
          const body: Omit<StartCardRequest, "request"> = { version: card.version, lastLine: { source: last?.source ?? "change", id: last?.id ?? 0 }, check: next.kind === "ready" ? next.id : null, missing };
          return requests.act(ofProject, number, "start", { request: identified(ofProject, number, body, sentToBot), ...body } satisfies StartCardRequest);
        },
        (sent) => (sent.kind === "done" ? { sentToBot: null, ...(missing !== null && { missing: "", isSendingBack: false }) } : { problem: problemWithCheck(sent) }),
      );
    },

    // The dialog of the Check shows what the server answered, and the card shows a refusal when nobody looks at the dialog anymore. Without an open card, nothing was sent.
    saveCheck: async (body: SaveCheckRequest, isSeen: () => boolean): Promise<Sent<CheckAnswer> | null> => {
      let answer: Sent<CheckAnswer> | null = null;
      await send(
        (ofProject, { number }) => requests.changeCheck(ofProject, number, "save", body),
        (sent) => {
          answer = sent;
          return isSeen() ? {} : { problem: problemOf(sent, changedSince) };
        },
      );
      return answer;
    },

    removeCheck: (seenCheck: number): Promise<void> =>
      send(
        (ofProject, { number }) => requests.changeCheck(ofProject, number, "remove", { seen: seenCheck } satisfies RemoveCheckRequest),
        (sent) => ({ problem: problemOf(sent, changedSince) }),
      ),

    runCheck: (): Promise<void> => {
      const next = nextCheck(opened.value?.check ?? { kind: "notRead" });
      if (next.kind !== "ready") return Promise.resolve();
      return send(
        (ofProject, { number, card }) => requests.act(ofProject, number, "check/run", { version: card.version, check: next.id } satisfies RunCheckRequest),
        (sent) => ({ problem: problemWithCheck(sent) }),
      );
    },

    stopCheck: (run: number): Promise<void> =>
      send(
        (ofProject, { number }) => requests.act(ofProject, number, "check/stop", { run } satisfies StopCheckRequest),
        (sent) => ({ problem: sent.kind === "noAnswer" ? notKnownIfStopped : problemOf(sent, changedSince) }),
      ),

    cardsOfProject: async (): Promise<readonly CardLineView[] | null> => {
      if (project.value === null) return null;
      const sent = await requests.list(project.value, doneToWaitFor);
      return sent.kind === "done" ? sent.answer.lines : null;
    },

    writeWait: (text: string): void => note({ wait: { text, problem: "" } }),
    refuseWait: (problem: string): void => note({ wait: { text: opened.value?.wait.text ?? "", problem } }),

    addWait: (waited: number, key: string): Promise<void> =>
      send(
        (ofProject, { number, card }) => requests.act(ofProject, number, "waits/add", { version: card.version, card: waited } satisfies ChangeWaitRequest),
        (sent, { wait }) => ({ wait: sent.kind === "done" ? nothingWritten.wait : { ...wait, problem: (sent.kind === "refused" && waitRefusal(sent.code, key)) || problemOf(sent, changedSince) } }),
      ),

    removeWait: (waited: number): Promise<void> =>
      send(
        (ofProject, { number, card }) => requests.act(ofProject, number, "waits/remove", { version: card.version, card: waited } satisfies ChangeWaitRequest),
        (sent) => ({ problem: problemOf(sent, changedSince) }),
      ),

    // It is an action of the other card, with the version that the user saw of it.
    confirmDone: ({ number: waited, version }: Pick<WaitedCardView, "number" | "version">): Promise<void> =>
      send(
        (ofProject) => requests.act(ofProject, waited, "confirm-done", { version } satisfies ConfirmDoneRequest),
        (sent) => ({ problem: problemOf(sent, otherChanged) }),
      ),

    cancelRun: (): Promise<void> => {
      const work = opened.value?.work;
      if (!work || !canCancel(work)) return Promise.resolve();
      return send(
        (ofProject, { number }) => requests.act(ofProject, number, "cancel", { run: work.run } satisfies CancelRunRequest),
        (sent) => ({ problem: sent.kind === "refused" && sent.code === "run_not_waiting" ? `${work.bot.name} already received this card.` : problemOf(sent, changedSince) }),
      );
    },

    answerRun: (): Promise<void> => {
      const question = questionOf(opened.value?.work ?? null);
      const text = opened.value?.answer.text ?? "";
      if (!question || question.hasNewerResult || !text.trim()) return Promise.resolve();
      return send(
        (ofProject, { number, sentToBot }) => {
          const body: Omit<AnswerRunRequest, "request"> = { run: question.run, question: question.question, text };
          return requests.act(ofProject, number, "answer", { request: identified(ofProject, number, body, sentToBot), ...body } satisfies AnswerRunRequest);
        },
        // The section says why it can't be sent now, beside the button.
        (sent) => (sent.kind === "done" ? { answer: nothingWritten.answer, sentToBot: null } : { problem: sent.kind === "refused" && sent.code === "result_waits" ? "" : problemOf(sent, changedSince) }),
      );
    },

    // What the user was writing in the field stays there.
    alreadyAnswered: (): Promise<void> => {
      const question = questionOf(opened.value?.work ?? null);
      if (!question || question.hasNewerResult) return Promise.resolve();
      return send(
        (ofProject, { number }) => requests.act(ofProject, number, "answer", alreadyAnswered(question.run, question.question, newIdentifier)),
        (sent) => {
          if (sent.kind === "noAnswer") return { problem: lostText };
          return { problem: sent.kind === "refused" && (sent.code === "result_waits" || isClosedQuestion(sent.code)) ? "" : problemOf(sent, changedSince) };
        },
      );
    },

    write: <Name extends Field>(name: Name, value: Fields[Name]): void => {
      if (opened.value) opened.value = { ...opened.value, ...wroteNow(opened.value, name), draft: written(opened.value.draft, name, value) };
    },

    useTheirs: (name: Field): void => {
      if (opened.value) opened.value = { ...opened.value, draft: taken(opened.value.draft, name, opened.value.card) };
    },

    writeComment: (text: string): void => {
      if (!opened.value) return;
      if (project.value !== null && opened.value.commentStep === "lost") savingOf(project.value, opened.value.number).end();
      opened.value = { ...opened.value, ...wroteNow(opened.value, "comment"), comment: text };
    },

    save: (): Promise<void> =>
      send(
        (ofProject, { number, draft }) => requests.act(ofProject, number, "edit", { version: draft.version, ...changesOf(draft) }),
        (sent, { draft, read }, card) => {
          if (sent.kind === "stale") return { draft: seen(draft, sent.card), problem: changedWhileWriting };
          const saved = sent.kind === "done" ? sent.answer.card : null;
          if (!saved) return { problem: problemOf(sent, changedWhileWriting) };
          return { draft: draftOf(saved), read: textsOf(card) === read ? textsOf(saved) : read, problem: "" };
        },
      ),

    act: (action: string, body: object = {}): Promise<void> =>
      send(
        (ofProject, { number, card }) => requests.act(ofProject, number, action, { ...body, version: card.version }),
        (sent) => ({ problem: problemOf(sent, changedSince) }),
        action === "remove",
      ),

    decide: (action: "approve" | "unapprove"): Promise<void> => {
      const card = opened.value;
      const isUnseen = card && (textsOf(card.card) !== card.read || hasTextChanges(card.draft));
      if (action === "approve" && isUnseen) return Promise.resolve();
      return send(
        (ofProject, { number, card: shown, reason }) => requests.act(ofProject, number, action, { ...(reason.trim() && { reason }), version: shown.version }),
        (sent, { reason }) => ({ reason: sent.kind === "done" ? "" : reason, problem: problemOf(sent, changedSince) }),
      );
    },

    // It approves the texts as they are now, so the user has to have seen them, as in "approve".
    confirmApproval: async (waiting: number): Promise<"done" | "notWaiting" | "notDone"> => {
      const card = opened.value;
      const isUnseen = card && (textsOf(card.card) !== card.read || hasTextChanges(card.draft));
      if (isUnseen || card?.card.waitingApproval?.change !== waiting) return "notDone";
      let end: "done" | "notWaiting" | "notDone" = "notDone";
      await send(
        (ofProject, { number, card: shown }) => requests.act(ofProject, number, "confirmApproval", { change: waiting, version: shown.version }),
        (sent) => {
          if (sent.kind === "done") end = "done";
          else if (sent.kind === "refused" && sent.code === "not_waiting") end = "notWaiting";
          return { problem: end === "notWaiting" ? "" : problemOf(sent, changedSince) };
        },
      );
      return end;
    },

    comment: async (): Promise<void> => {
      const [ofProject, card] = [project.value, opened.value];
      if (ofProject === null || !card || card.isSending || card.isGone) return;
      const { number, comment, sentComment } = card;
      const saving = savingOf(ofProject, number);
      const next = sentComment?.content === comment ? sentComment : { content: comment, id: newIdentifier() };
      change(ofProject, number, () => ({ sentComment: next, isSending: true, problem: "" }));
      const attempt = saving.begin();
      const sent = await requests.comment(ofProject, number, { id: next.id, text: comment });
      const isDone = sent.kind === "done";
      const isOpenYet = project.value === ofProject && openingNumber.value === number;
      let isOld = false;
      let isCounted = false;
      change(ofProject, number, (notes) => {
        isCounted = notes.sentComment?.id === next.id && (isDone || saving.isNewest(attempt));
        if (!isCounted) return {};
        // Once the wait is over the card is free, and another action can be on its way.
        const isHeld = isBeingSaved(notes.commentStep);
        isOld = isDone && isHeld && isOpenYet;
        const free = isHeld ? { isSending: isOld } : {};
        if (isDone) return { ...free, sentComment: null, ...(notes.comment === comment && { comment: "" }) };
        return { ...free, ...(sent.kind !== "noAnswer" && { problem: problemOf(sent, changedSince) }) };
      });
      if (isCounted) saving.end(sent.kind === "noAnswer" ? "lost" : "none");
      if (project.value !== ofProject) return;
      const reading = refresh();
      if (isOld) {
        await endOf(newestCardRead);
        change(ofProject, number, () => ({ isSending: false }));
      }
      await reading;
    },

    create: async (): Promise<boolean> => {
      const [ofProject, fields] = [project.value, newCard.value];
      if (ofProject === null || isCreating.value) return false;
      isCreating.value = true;
      newProblem.value = "";
      const content = JSON.stringify(fields);
      const earlier = sentCards.get(ofProject);
      const next = earlier?.content === content ? earlier : { content, id: newIdentifier() };
      sentCards.set(ofProject, next);
      keepNew(ofProject);
      const sent = await requests.create(ofProject, { id: next.id, ...fields });
      isCreating.value = false;
      if (sent.kind === "done") {
        sentCards.delete(ofProject);
        newCards.delete(ofProject);
        newTexts.keep(ofProject, null);
      }
      if (project.value !== ofProject) return false;
      if (sent.kind === "done") {
        newCard.value = emptyCard;
      }
      const isEpicGone = sent.kind === "refused" && sent.code === "epic_not_found";
      if (!isEpicGone) newProblem.value = problemOf(sent, changedSince);
      await readList();
      if (isEpicGone && project.value === ofProject) {
        newCard.value = { ...newCard.value, epic: null };
        newProblem.value = list.value?.epics.some(({ id }) => id !== fields.epic) ? chooseAnotherEpic : noEpicLeft;
      }
      return sent.kind === "done";
    },
  };
}
