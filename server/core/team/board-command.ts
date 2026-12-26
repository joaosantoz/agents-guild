import { shownFiles } from "./card-conflicts.ts";
import type { BoardPlace, BoardStore, Caller, Card, CardChange, CardKey, CardKind, CardLine, Epic, Place, Priority, PullRequestAction } from "../ports/board.ts";
import { normalName } from "../ports/names.ts";
import type { RecordedApproval, WaitReason } from "../ports/user-approvals.ts";
import type { RecordRefusal } from "./user-approvals.ts";
import { longestLink, openPullRequests, type OpenPullRequest, plainLink, type PullRequestProblem } from "./pull-requests.ts";
import { type Board, type CardRefusal, type CardRequest, comparedEpicName, type EpicProblem, type EpicRequest, longestCardText, longestEpicName, longestTitle, type TextProblem } from "./board.ts";

type Changing = { readonly card: string; readonly version: number };

export type BoardAction =
  | { readonly kind: "listCards"; readonly place: Place | null; readonly bot: string | null; readonly isApproved: boolean | null; readonly isNewestFirst: boolean; readonly epic?: string | null }
  | { readonly kind: "showCard"; readonly card: string }
  | { readonly kind: "createCard"; readonly title: string; readonly details: string; readonly doneWhen: string; readonly priority: Priority | null; readonly type: CardKind | null; readonly bot: string | null; readonly ideaOf: string | null; readonly epic?: string }
  | (Changing & { readonly kind: "editCard"; readonly title?: string; readonly details?: string; readonly doneWhen?: string; readonly priority?: Priority | null; readonly type?: CardKind | null })
  | (Changing & { readonly kind: "moveCard"; readonly place: Place; readonly before: string | null })
  | (Changing & { readonly kind: "orderCard"; readonly before: string | null })
  | (Changing & { readonly kind: "assignCard"; readonly bot: string | null })
  | (Changing & { readonly kind: "approveCard"; readonly reason: string })
  | (Changing & { readonly kind: "unapproveCard"; readonly reason: string })
  | (Changing & { readonly kind: "recordApproval"; readonly message: number })
  | { readonly kind: "commentCard"; readonly card: string; readonly text: string }
  | { readonly kind: "tellPullRequest"; readonly card: string; readonly action: PullRequestAction; readonly link: string; readonly reviewer: string | null; readonly reason: string | null }
  | EpicAction;

type EpicAction =
  | { readonly kind: "listEpics" }
  | { readonly kind: "createEpic"; readonly name: string }
  | { readonly kind: "renameEpic"; readonly epic: string; readonly name: string }
  | { readonly kind: "removeEpic"; readonly epic: string; readonly isConfirmed: boolean }
  | { readonly kind: "putInEpic"; readonly card: string; readonly epic: string | null };

type ShownChange = Omit<CardChange, "id" | "source" | "author" | "startedBy" | "reviewer"> & { readonly author: string; readonly startedBy?: string; readonly reviewer?: string };

type ShownPullRequest = Pick<OpenPullRequest, "link" | "number"> & {
  readonly last: { readonly action: OpenPullRequest["last"]["action"]; readonly bot: string };
  readonly waitsFor: { readonly step: "review" | "correction"; readonly bot: string | null } | { readonly step: "merge" };
};

type ShownLine = Pick<Card, "version" | "title" | "place" | "priority"> & { readonly key: string; readonly bot: string | null; readonly type: CardKind | null; readonly epic: string | null };

type ShownRecord = Pick<RecordedApproval, "message" | "writtenAtMilliseconds" | "words"> & { readonly recordedBy: string; readonly question: { readonly author: string; readonly text: string } | null };

type ShownCard = ShownLine & Pick<Card, "details" | "doneWhen" | "isFixed"> & {
  readonly check: { readonly id: number; readonly command: string; readonly folder: string; readonly allowsWorktree: boolean } | null;
  readonly createdBy: string;
  readonly ideaOf: string;
  readonly approval: { readonly author: string; readonly createdAtMilliseconds: number; readonly changedSince: readonly ShownChange[]; readonly recorded?: ShownRecord } | null;
  readonly waitingApproval?: ShownRecord;
  readonly pullRequests?: readonly ShownPullRequest[];
  readonly conflicts?: readonly { readonly card: string; readonly bot: string; readonly files: readonly string[]; readonly more: number }[];
  readonly history: readonly ShownChange[];
};

export type BoardAnswer =
  | { readonly kind: "cards"; readonly cards: readonly (ShownLine & { readonly approval: "none" | "approved" | "changedSince" })[]; readonly leftOut: number }
  | { readonly kind: "card" | "stale"; readonly card: ShownCard }
  | { readonly kind: "cardSaved"; readonly change: "created" | "changed" | "unchanged"; readonly key: string; readonly version: number }
  | { readonly kind: "approvalRecorded"; readonly key: string; readonly version: number; readonly waitsBecause: readonly WaitReason[] }
  | { readonly kind: "commented"; readonly key: string }
  | { readonly kind: "pullRequestTold"; readonly key: string; readonly action: PullRequestAction; readonly link: string; readonly isChanged: boolean }
  | { readonly kind: "epics"; readonly epics: readonly Omit<Epic, "id">[] }
  | { readonly kind: "epicSaved"; readonly change: "created" | "renamed" | "removed" | "unchanged"; readonly name: string }
  | { readonly kind: "cardInEpic"; readonly key: string; readonly epic: string | null; readonly isChanged: boolean }
  | { readonly kind: "refused"; readonly reason: string };

export type BoardCommand = (session: number, action: BoardAction) => BoardAnswer | null;

class Refusal extends Error {}

const noCard = (asked: string) => new Refusal(`There is no card ${asked} in this project.`);

const listed = 50;
const orderOfPlaces: readonly Place[] = ["doing", "todo", "backlog", "done"];
const longFields: readonly CardChange["field"][] = ["details", "done_when"];
const nothingSaved = "Nothing was saved.";

const reasons = {
  notYourCard: "A bot changes only the cards that it created or that are assigned to it. To change others, it needs the permission to manage the board, which only the user gives.",
  onlyUser: "Only the user takes back an approval that the user gave.",
  onlyManager: "Only the user, or a bot with the permission to manage the board, approves a card or takes an approval back.",
  ownIdea: "A bot can't approve its own idea.",
  approvedByUser: "The user has already approved this card.",
  notApproved: "This card isn't approved.",
  cardFixed: "The user fixed this card in its place, so a bot can't move it.",
  notWaiting: "No approval waits for the user on this card.",
  hasCheck: "This card has a Check, so a bot can't move it to Done. Only the user can.",
  runOpen: "This card was started and its run hasn't ended, so a bot can't move it, and nobody can change its bot.",
} as const;

const recordReasons = {
  mayNotRecord: "Your bot doesn't have the permission to record approvals of the user. Only the user gives it, on the page.",
  userApproved: "The user has already approved this card as it is.",
  alreadyWaits: "This approval is already recorded, and waits for the user to confirm it on the page.",
  messageNotFound: "There is no message with this number in your conversation with the user, or in a room where you were when it was written.",
  messageNotOfUser: "The user didn't write this message.",
  messageNotFromPage: "The user didn't write this message in this app.",
  messageNotArrived: "This message didn't arrive at your terminal, or the server isn't sure that it did.",
} as const satisfies Readonly<Record<Exclude<RecordRefusal["kind"], "stale" | "namesNotAll">, string>>;

const epicReasons = {
  onlyManager: "Only the user, or a bot with the permission to manage the board, changes the epics and the cards in them.",
  epicNotFound: "This epic isn't in the project.",
  epicNameTaken: "This project already has an epic with this name.",
} as const;

const linkReasons = {
  notHttps: "The link has to be a whole address that begins with https://.",
  hasUser: "The link has a user or a password in it. Give it without them.",
  tooLong: `The link is too long. The limit is ${longestLink} characters.`,
} as const;

const pullRequestReasons = {
  ownReview: "You opened this pull request, so another bot has to be its reviewer.",
  alreadyMerged: "This card says that this pull request was merged. If it wasn't, run opened again.",
} as const satisfies Readonly<Record<Exclude<PullRequestProblem["kind"], "linkRefused">, string>>;

const limits = { title: `${longestTitle} characters`, epicName: `${longestEpicName} characters` } as const;

const fieldNames = { title: "title", details: "details", doneWhen: "\"done when\"", comment: "comment", reason: "reason", epicName: "name of the epic", result: "text of the result", answer: "answer" } as const;

export function reasonOfText({ field, problem }: TextProblem): string {
  const name = `The ${fieldNames[field]}`;
  if (problem === "empty") return `${name} is empty.`;
  if (problem === "invisibleCharacter") return `${name} has a character that doesn't show, or a line break.`;
  if (problem === "controlCharacter") return `${name} has a control character, which a terminal could take for a key.`;
  return `${name} is too long. The limit is ${field === "title" || field === "epicName" ? limits[field] : `${longestCardText} bytes`}.`;
}

export function createBoardCommand(store: Pick<BoardStore, "placeOf" | "cards" | "card" | "history" | "check" | "epics" | "conflictsOf">, board: Board): BoardCommand {
  function answerIn({ bot: callerId, project, cardPrefix, bots }: BoardPlace, action: BoardAction): BoardAnswer {
    const caller: Caller = { kind: "bot", bot: callerId };
    const keyOf = (number: number) => `${cardPrefix}-${number}`;

    function nameOf(id: number): string {
      const bot = bots.find((candidate) => candidate.id === id);
      return bot ? `${bot.name}${bot.isRemoved ? " (removed)" : ""}` : `bot ${id}`;
    }

    function cardKey(asked: string): CardKey {
      const [, prefix, digits] = /^(?:(.+)-)?([1-9]\d{0,14})$/.exec(asked) ?? [];
      const isHere = digits !== undefined && (prefix === undefined || prefix.toLowerCase() === cardPrefix.toLowerCase());
      const key = { project, number: Number(digits) };
      if (!isHere || !store.card(key)) throw noCard(asked);
      return key;
    }

    function botNamed(name: string): number {
      const bot = bots.find((candidate) => !candidate.isRemoved && candidate.name === normalName(name));
      if (!bot) throw new Refusal(`There is no bot ${name} in this project.`);
      return bot.id;
    }

    function epicNamed(name: string): Epic {
      const epic = store.epics(project).find((candidate) => comparedEpicName(candidate.name) === comparedEpicName(name));
      if (!epic) throw new Refusal(`There is no epic ${name} in this project.`);
      return epic;
    }

    const valueOf = (field: CardChange["field"], value: string | null) => (field === "bot" && value !== null ? nameOf(Number(value)) : value);

    const changeOf = ({ author, field, previous, value, reason, createdAtMilliseconds, runBot, startedBy, reviewer }: CardChange): ShownChange => ({
      author: authorName(author),
      field,
      previous: runBot === undefined ? valueOf(field, previous) : nameOf(runBot),
      value: valueOf(field, value),
      reason,
      createdAtMilliseconds,
      ...(startedBy !== undefined && { startedBy: nameOf(startedBy) }),
      ...(reviewer !== undefined && { reviewer: nameOf(reviewer) }),
    });

    const epicNames = () => new Map(store.epics(project).map(({ id, name }) => [id, name]));

    const lineOf = ({ number, version, title, place, priority, kind, bot, epic }: Omit<CardLine, "approval">, names = epicNames()): ShownLine => ({
      key: keyOf(number),
      version,
      title,
      place,
      priority,
      type: kind,
      bot: bot === null ? null : nameOf(bot),
      epic: epic === null ? null : (names.get(epic) ?? null),
    });

    const authorName = (author: CardChange["author"]) => (author.kind === "bot" ? nameOf(author.bot) : author.kind);

    const recordOf = ({ recordedBy, message, writtenAtMilliseconds, words, question }: RecordedApproval): ShownRecord => ({
      recordedBy: nameOf(recordedBy),
      message,
      writtenAtMilliseconds,
      words,
      question: question && { author: authorName(question.author), text: question.text },
    });

    const pullRequestOf = ({ link, number, last, waitsFor }: OpenPullRequest): ShownPullRequest => ({
      link,
      number,
      last: { action: last.action, bot: nameOf(last.bot) },
      waitsFor: waitsFor.step === "merge" ? waitsFor : { step: waitsFor.step, bot: waitsFor.bot === null ? null : nameOf(waitsFor.bot) },
    });

    function shown(card: Card): ShownCard {
      const { details, doneWhen, isFixed, createdBy, ideaOf, approval, waitingApproval } = card;
      const check = store.check(card);
      const lines = store.history(card);
      const pullRequests = openPullRequests(lines).map(pullRequestOf);
      const conflicts = store.conflictsOf(card).map(({ card: number, bot, files }) => ({ card: keyOf(number), bot: nameOf(bot), files: shownFiles(files).shown, more: shownFiles(files).more }));
      const history = lines.map((change) => changeOf(longFields.includes(change.field) ? { ...change, previous: null, value: null } : change));
      return {
        ...lineOf(card),
        details,
        doneWhen,
        check: check && { id: check.id, command: check.command, folder: check.folder, allowsWorktree: check.allowsWorktree },
        isFixed,
        createdBy: createdBy === null ? "user" : nameOf(createdBy),
        ideaOf: ideaOf === null ? "user" : nameOf(ideaOf),
        approval: approval && { author: authorName(approval.author), ...(approval.recorded && { recorded: recordOf(approval.recorded) }), createdAtMilliseconds: approval.createdAtMilliseconds, changedSince: approval.changedSince.map(changeOf) },
        ...(waitingApproval && { waitingApproval: recordOf(waitingApproval) }),
        ...(pullRequests.length > 0 && { pullRequests }),
        ...(conflicts.length > 0 && { conflicts }),
        history,
      };
    }

    function refusalOf(refusal: Exclude<CardRefusal, { readonly card: Card }>): string {
      if (refusal.kind === "textRefused") return reasonOfText(refusal);
      if (refusal.kind === "botNotFound") return "This bot isn't in the project.";
      if (refusal.kind === "botBeingRemoved") return `The bot ${nameOf(refusal.bot)} is being removed.`;
      if (refusal.kind === "botArchived") return `The bot ${nameOf(refusal.bot)} is archived. Only the user can bring it back.`;
      if (refusal.kind === "overFixedCard") return `The user fixed ${keyOf(refusal.number)} in its place, so a bot can't put a card above it.`;
      if (refusal.kind === "notInColumn") return `${keyOf(refusal.number)} isn't in that column.`;
      return reasons[refusal.kind];
    }

    function list({ place, bot, isApproved, isNewestFirst, epic }: Extract<BoardAction, { readonly kind: "listCards" }>): BoardAnswer {
      const found = store.cards(project, { ...(place && { place }), ...(bot !== null && { bot: botNamed(bot) }), ...(isApproved !== null && { isApproved }), ...(epic !== undefined && { epic: epic === null ? null : epicNamed(epic).id }) });
      const names = epicNames();
      const sorted = isNewestFirst ? found.toSorted((one, other) => other.number - one.number) : orderOfPlaces.flatMap((each) => found.filter((card) => card.place === each));
      const cards = sorted.slice(0, listed).map((card) => ({ ...lineOf(card, names), approval: approvalOf(card) }));
      return { kind: "cards", cards, leftOut: found.length - cards.length };
    }

    function saved(result: ReturnType<Board["change"]>, asked: string): BoardAnswer {
      if (result.kind === "stale") return { kind: "stale", card: shown(result.card) };
      if (result.kind === "unchanged") return { kind: "cardSaved", change: "unchanged", key: keyOf(result.card.number), version: result.card.version };
      if (result.kind === "changed" && result.card) return { kind: "cardSaved", change: "changed", key: keyOf(result.card.number), version: result.card.version };
      if (result.kind === "changed" || isMissing(result)) throw noCard(asked);
      throw new Refusal(refusalOf(result));
    }

    function create({ title, details, doneWhen, priority, type, bot, ideaOf, epic }: Extract<BoardAction, { readonly kind: "createCard" }>): BoardAnswer {
      const result = board.create(caller, { project, title, details, doneWhen, priority, cardKind: type, bot: bot === null ? null : botNamed(bot), ideaOf: ideaOf === null ? null : botNamed(ideaOf), epic: epic === undefined ? null : epicNamed(epic).id });
      if (result.kind === "created") return { kind: "cardSaved", change: "created", key: keyOf(result.card.number), version: result.card.version };
      if (isMissing(result)) throw new Refusal("This bot isn't in the project.");
      if (isEpicProblem(result)) throw new Refusal(epicReasons[result.kind]);
      throw new Refusal(refusalOf(result));
    }

    function record({ card: asked, version, message }: Extract<BoardAction, { readonly kind: "recordApproval" }>): BoardAnswer {
      const result = board.record(callerId, cardKey(asked), version, message);
      if (result.kind === "stale") return { kind: "stale", card: shown(result.card) };
      if (result.kind === "changed" && result.card) return { kind: "approvalRecorded", key: keyOf(result.card.number), version: result.card.version, waitsBecause: result.card.waitingApproval?.waitsBecause ?? [] };
      if (result.kind === "changed" || isMissing(result)) throw noCard(asked);
      if (result.kind === "namesNotAll") throw new Refusal(`This message already approved another card. It can approve more than one only if the user named each of them in it: ${result.numbers.map(keyOf).join(", ")}.`);
      throw new Refusal(recordReasons[result.kind]);
    }

    function reviewerNamed(name: string): number {
      const id = botNamed(name);
      if (bots.some((bot) => bot.id === id && bot.isArchived)) throw new Refusal(`The bot ${nameOf(id)} is archived, so it can't review. Only the user can bring it back.`);
      return id;
    }

    function tellPullRequest({ card: asked, action: done, link, reviewer, reason }: Extract<BoardAction, { readonly kind: "tellPullRequest" }>): BoardAnswer {
      const key = cardKey(asked);
      const result = board.tellPullRequest(key, { bot: callerId, action: done, link, reviewer: reviewer === null ? null : reviewerNamed(reviewer), reason });
      if (result.kind === "told" || result.kind === "unchanged") return { kind: "pullRequestTold", key: keyOf(key.number), action: done, link: String(plainLink(link)), isChanged: result.kind === "told" };
      if (result.kind === "textRefused") throw new Refusal(reasonOfText(result));
      if (isMissing(result)) throw noCard(asked);
      throw new Refusal(result.kind === "linkRefused" ? linkReasons[result.problem] : pullRequestReasons[result.kind]);
    }

    function comment(asked: string, text: string): BoardAnswer {
      const key = cardKey(asked);
      const result = board.comment(caller, key, text);
      if (result.kind === "commented") return { kind: "commented", key: keyOf(key.number) };
      if (result.kind === "textRefused") throw new Refusal(reasonOfText(result));
      throw noCard(asked);
    }

    function changeEpic(asked: Exclude<EpicAction, { readonly kind: "listEpics" | "putInEpic" }>): BoardAnswer {
      const savedAs = (request: EpicRequest, change: "created" | "renamed" | "removed", name: string): BoardAnswer => {
        const result = board.changeEpic(caller, project, request);
        if (result.kind === "epicChanged") return { kind: "epicSaved", change, name: result.epic?.name ?? name };
        if (result.kind === "epicUnchanged") return { kind: "epicSaved", change: "unchanged", name: result.epic.name };
        if (result.kind === "textRefused") throw new Refusal(reasonOfText(result));
        throw new Refusal(isEpicProblem(result) ? epicReasons[result.kind] : "This bot isn't in the project.");
      };
      if (asked.kind === "createEpic") return savedAs({ kind: "create", name: asked.name }, "created", asked.name);
      const epic = epicNamed(asked.epic);
      if (asked.kind === "renameEpic") return savedAs({ kind: "rename", epic: epic.id, name: asked.name }, "renamed", asked.name);
      if (!asked.isConfirmed) throw new Refusal(unconfirmed(epic));
      return savedAs({ kind: "remove", epic: epic.id }, "removed", epic.name);
    }

    function putInEpic(asked: string, name: string | null): BoardAnswer {
      const key = cardKey(asked);
      const result = board.putInEpic(caller, key, name === null ? null : epicNamed(name).id);
      if (isEpicProblem(result)) throw new Refusal(epicReasons[result.kind]);
      if ((result.kind !== "changed" && result.kind !== "unchanged") || !result.card) throw noCard(asked);
      return { kind: "cardInEpic", key: keyOf(key.number), epic: lineOf(result.card).epic, isChanged: result.kind === "changed" };
    }

    const numberOf = (asked: string | null) => (asked === null ? null : cardKey(asked).number);

    function requestOf(change: Exclude<Extract<BoardAction, Changing>, { readonly kind: "recordApproval" }>, card: Card): CardRequest {
      if (change.kind === "moveCard") return { kind: "move", place: change.place, before: numberOf(change.before) };
      if (change.kind === "orderCard") return { kind: "move", place: card.place, before: numberOf(change.before) };
      if (change.kind === "assignCard") return { kind: "assign", bot: change.bot === null ? null : botNamed(change.bot) };
      if (change.kind === "approveCard") return { kind: "approve", reason: change.reason };
      if (change.kind === "unapproveCard") return { kind: "unapprove", reason: change.reason };
      const { kind: _kind, card: _card, version: _version, type, ...changes } = change;
      return { kind: "edit", ...changes, ...(type !== undefined && { cardKind: type }) };
    }

    function present(asked: string): Card {
      const card = store.card(cardKey(asked));
      if (!card) throw noCard(asked);
      return card;
    }

    if (action.kind === "listCards") return list(action);
    if (action.kind === "showCard") return { kind: "card", card: shown(present(action.card)) };
    if (action.kind === "createCard") return create(action);
    if (action.kind === "recordApproval") return record(action);
    if (action.kind === "commentCard") return comment(action.card, action.text);
    if (action.kind === "tellPullRequest") return tellPullRequest(action);
    if (action.kind === "listEpics") return { kind: "epics", epics: store.epics(project).map(({ name, cardCount, doneCount }) => ({ name, cardCount, doneCount })) };
    if (action.kind === "putInEpic") return putInEpic(action.card, action.epic);
    if (action.kind === "createEpic" || action.kind === "renameEpic" || action.kind === "removeEpic") return changeEpic(action);
    const card = present(action.card);
    return saved(board.change(caller, card, action.version, requestOf(action, card)), action.card);
  }

  return (session, action) => {
    const place = store.placeOf(session);
    if (!place) return null;
    try {
      return answerIn(place, action);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      const isReading = action.kind === "listCards" || action.kind === "showCard" || action.kind === "listEpics";
      return { kind: "refused", reason: isReading ? error.message : `${error.message} ${nothingSaved}` };
    }
  };
}

type Missing = { readonly kind: "callerNotFound" | "cardNotFound" | "projectNotFound" };

const isMissing = (result: { readonly kind: string }): result is Missing => ["callerNotFound", "cardNotFound", "projectNotFound"].includes(result.kind);

const isEpicProblem = (result: { readonly kind: string }): result is EpicProblem => Object.hasOwn(epicReasons, result.kind);

function unconfirmed({ name, cardCount }: Epic): string {
  const cards = cardCount === 1 ? "1 card, which leaves it and stays" : `${cardCount} cards, which leave it and stay`;
  return `The epic ${name} has ${cardCount === 0 ? "no cards" : `${cards} on the board`}. To remove it, add --confirm.`;
}

function approvalOf({ approval }: CardLine): "none" | "approved" | "changedSince" {
  if (!approval) return "none";
  return approval.hasChangedSince ? "changedSince" : "approved";
}
