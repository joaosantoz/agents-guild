import { type BoardAction, cardPlaces, cardPriorities, cardTypes, pullRequestActions } from "../../contract/board.ts";

type Fields = Readonly<Record<string, unknown>>;

const isText = (value: unknown): value is string => typeof value === "string";
const isTextOrNull = (value: unknown): value is string | null => value === null || isText(value);
const isAbsentOrText = (value: unknown): value is string | undefined => value === undefined || isText(value);
const isVersion = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const isOneOf = <Known extends string>(known: readonly Known[], value: unknown): value is Known => known.some((item) => item === value);
const isOneOrNull = <Known extends string>(known: readonly Known[], value: unknown): value is Known | null => value === null || isOneOf(known, value);

function editionOf({ card, version, title, details, doneWhen, priority, type }: Fields): BoardAction | null {
  if (!isText(card) || !isVersion(version) || !isAbsentOrText(title) || !isAbsentOrText(details) || !isAbsentOrText(doneWhen)) return null;
  if ((priority !== undefined && !isOneOrNull(cardPriorities, priority)) || (type !== undefined && !isOneOrNull(cardTypes, type))) return null;
  return {
    kind: "editCard",
    card,
    version,
    ...(title !== undefined && { title }),
    ...(details !== undefined && { details }),
    ...(doneWhen !== undefined && { doneWhen }),
    ...(priority !== undefined && { priority }),
    ...(type !== undefined && { type }),
  };
}

function changeOf(fields: Fields): BoardAction | null {
  const { kind, card, version, place, before, bot, reason, message } = fields;
  if (!isText(card) || !isVersion(version)) return null;
  if (kind === "editCard") return editionOf(fields);
  if (kind === "moveCard") return isOneOf(cardPlaces, place) && isTextOrNull(before) ? { kind, card, version, place, before } : null;
  if (kind === "orderCard") return isTextOrNull(before) ? { kind, card, version, before } : null;
  if (kind === "recordApproval") return isVersion(message) ? { kind, card, version, message } : null;
  if (kind === "assignCard") return isTextOrNull(bot) ? { kind, card, version, bot } : null;
  return (kind === "approveCard" || kind === "unapproveCard") && isText(reason) ? { kind, card, version, reason } : null;
}

function epicActionOf({ kind, card, epic, name, isConfirmed }: Fields): BoardAction | null {
  if (kind === "listEpics") return { kind };
  if (kind === "createEpic") return isText(name) ? { kind, name } : null;
  if (kind === "renameEpic") return isText(epic) && isText(name) ? { kind, epic, name } : null;
  if (kind === "removeEpic") return isText(epic) && typeof isConfirmed === "boolean" ? { kind, epic, isConfirmed } : null;
  return kind === "putInEpic" && isText(card) && isTextOrNull(epic) ? { kind, card, epic } : null;
}

export function boardActionOf(fields: Fields): BoardAction | null {
  const { kind, card, text, place, bot, isApproved, isNewestFirst, title, details, doneWhen, priority, type, ideaOf, epic, action, link, reviewer, reason } = fields;
  if (kind === "listCards") {
    const isListing = isOneOrNull(cardPlaces, place) && isTextOrNull(bot) && (isApproved === null || typeof isApproved === "boolean") && typeof isNewestFirst === "boolean" && (epic === undefined || isTextOrNull(epic));
    return isListing ? { kind, place, bot, isApproved, isNewestFirst, ...(epic !== undefined && { epic }) } : null;
  }
  if (kind === "showCard") return isText(card) ? { kind, card } : null;
  if (kind === "commentCard") return isText(card) && isText(text) ? { kind, card, text } : null;
  if (kind === "tellPullRequest") {
    const isTelling = isText(card) && isOneOf(pullRequestActions, action) && isText(link) && isTextOrNull(reviewer) && (reviewer === null || action === "opened") && isTextOrNull(reason);
    return isTelling ? { kind, card, action, link, reviewer, reason } : null;
  }
  if (kind !== "createCard") return epicActionOf(fields) ?? changeOf(fields);
  const isCreation = isText(title) && isText(details) && isText(doneWhen) && isOneOrNull(cardPriorities, priority) && isOneOrNull(cardTypes, type) && isTextOrNull(bot) && isTextOrNull(ideaOf) && isAbsentOrText(epic);
  return isCreation ? { kind, title, details, doneWhen, priority, type, bot, ideaOf, ...(epic !== undefined && { epic }) } : null;
}
