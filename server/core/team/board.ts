import type { BoardCaller, BoardStore, BoardView, Caller, Card, CardCreation, CardKey, CardKind, CardTexts, CardView, CardWrite, MissingCard, NewCardChange, Place, Priority } from "../ports/board.ts";
import { bytesOf, hasControls, withPlainLines } from "../text.ts";

export const longestTitle = 200;
export const longestCardText = 30_000;

const invisible = /[\p{C}\p{Default_Ignorable_Code_Point}\u2028\u2029\u2800]/u;
const emojis = /\p{RGI_Emoji}/gv;

export type TextProblem = { readonly kind: "textRefused"; readonly field: keyof CardTexts | "comment" | "reason"; readonly problem: "empty" | "tooLong" | "invisibleCharacter" | "controlCharacter" };

export type BotProblem = { readonly kind: "botNotFound" | "botBeingRemoved"; readonly bot: number };

export type CardRefusal =
  | TextProblem
  | BotProblem
  | { readonly kind: "stale"; readonly card: Card }
  | { readonly kind: "unchanged"; readonly card: Card }
  | { readonly kind: "notYourCard" | "onlyUser" | "onlyManager" | "ownIdea" | "approvedByUser" | "notApproved" | "cardFixed" }
  | { readonly kind: "overFixedCard" | "notInColumn"; readonly number: number };

export type CardRequest =
  | ({ readonly kind: "edit" } & Partial<CardTexts & { readonly priority: Priority | null; readonly cardKind: CardKind | null }>)
  | { readonly kind: "assign"; readonly bot: number | null }
  | { readonly kind: "move"; readonly place: Place; readonly before: number | null }
  | { readonly kind: "fix"; readonly isFixed: boolean }
  | { readonly kind: "approve"; readonly reason?: string }
  | { readonly kind: "unapprove"; readonly reason?: string }
  | { readonly kind: "remove" };

export type CardProposal = CardTexts & {
  readonly project: number;
  readonly priority: Priority | null;
  readonly cardKind: CardKind | null;
  readonly bot: number | null;
  readonly ideaOf: number | null;
};

type Request<Kind extends CardRequest["kind"]> = Extract<CardRequest, { readonly kind: Kind }>;
type Values = CardWrite["card"];

const textFields = ["title", "details", "doneWhen"] as const;
const fieldNames = { title: "title", details: "details", doneWhen: "done_when", priority: "priority", kind: "kind", bot: "bot", place: "place", isFixed: "fixed" } as const;

export function problemWithTitle(title: string): TextProblem | null {
  const refused = (problem: TextProblem["problem"]): TextProblem => ({ kind: "textRefused", field: "title", problem });
  if (invisible.test(title.replaceAll(emojis, ""))) return refused("invisibleCharacter");
  if (title.trim() === "") return refused("empty");
  return [...title].length > longestTitle ? refused("tooLong") : null;
}

export function problemWithLongText(field: "details" | "doneWhen" | "comment" | "reason", text: string): TextProblem | null {
  if (hasControls(text)) return { kind: "textRefused", field, problem: "controlCharacter" };
  if ((field === "comment" || field === "reason") && text.trim() === "") return { kind: "textRefused", field, problem: "empty" };
  return bytesOf(text) > longestCardText ? { kind: "textRefused", field, problem: "tooLong" } : null;
}

const problemWithTexts = ({ title, details, doneWhen }: CardTexts): TextProblem | null => problemWithTitle(title) ?? problemWithLongText("details", details) ?? problemWithLongText("doneWhen", doneWhen);

const withPlainTexts = <Texts extends Partial<CardTexts>>(texts: Texts): Texts => ({ ...texts, ...Object.fromEntries(textFields.flatMap((field) => (texts[field] === undefined ? [] : [[field, withPlainLines(texts[field])]]))) });

function problemWithBot(bot: number | null, { presenceOf }: BoardView): BotProblem | null {
  if (bot === null) return null;
  const presence = presenceOf(bot);
  if (presence === "present") return null;
  return { kind: presence === "missing" ? "botNotFound" : "botBeingRemoved", bot };
}

const isManager = (caller: BoardCaller): boolean => caller.kind === "user" || caller.managesBoard;

const mayChange = (caller: BoardCaller, { createdBy, bot }: Card): boolean => isManager(caller) || (caller.kind === "bot" && [createdBy, bot].includes(caller.bot));

const valuesOf = ({ title, details, doneWhen, place, isFixed, priority, kind, bot, createdBy, ideaOf }: Card): Values => ({ title, details, doneWhen, place, isFixed, priority, kind, bot, createdBy, ideaOf });

const textOfValue = (value: Values[keyof Values]): string | null => (value === null ? null : String(value));

const written = (card: Card, changes: readonly NewCardChange[], parts: Partial<CardWrite>): CardWrite => ({ kind: "write", card: valuesOf(card), approval: "kept", isRemoved: false, order: null, changes, ...parts });

function withValues(card: Card, values: Partial<Pick<Values, keyof typeof fieldNames>>): CardWrite | CardRefusal {
  const next = { ...valuesOf(card), ...values };
  const names = (Object.keys(fieldNames) as (keyof typeof fieldNames)[]).filter((name) => next[name] !== card[name]);
  if (!names.length) return { kind: "unchanged", card };
  return written(card, names.map((name) => ({ field: fieldNames[name], previous: textOfValue(card[name]), value: textOfValue(next[name]) })), { card: next });
}

function edited({ card }: CardView, { title = card.title, details = card.details, doneWhen = card.doneWhen, priority = card.priority, cardKind = card.kind }: Request<"edit">): CardWrite | CardRefusal {
  const texts = withPlainTexts({ title, details, doneWhen });
  return problemWithTexts(texts) ?? withValues(card, { ...texts, priority, kind: cardKind });
}

function moved({ card, caller, column }: CardView, { place, before }: Request<"move">): CardWrite | CardRefusal {
  if (caller.kind === "bot" && card.isFixed) return { kind: "cardFixed" };
  const present = column(place);
  const others = present.filter(({ number }) => number !== card.number);
  const index = before === null ? others.length : others.findIndex(({ number }) => number === before);
  if (index === -1) return { kind: "notInColumn", number: before ?? 0 };
  const previous = present.findIndex(({ number }) => number === card.number);
  const passed = others.slice(index, previous === -1 ? undefined : previous).find(({ isFixed }) => isFixed);
  if (caller.kind === "bot" && passed) return { kind: "overFixedCard", number: passed.number };
  const order = others.map(({ number }) => number).toSpliced(index, 0, card.number);
  if (place !== card.place) return written(card, [{ field: "place", previous: card.place, value: place }], { card: { ...valuesOf(card), place }, order });
  return index === previous ? { kind: "unchanged", card } : written(card, [{ field: "order", previous: String(previous + 1), value: String(index + 1) }], { order });
}

function approved({ card, caller }: CardView): CardWrite | CardRefusal {
  if (!isManager(caller)) return { kind: "onlyManager" };
  if (caller.kind === "bot" && card.ideaOf === caller.bot) return { kind: "ownIdea" };
  if (caller.kind === "bot" && card.approval?.author.kind === "user") return { kind: "approvedByUser" };
  const isSame = card.approval?.author.kind === caller.kind && !card.approval.changedSince.length;
  return isSame ? { kind: "unchanged", card } : written(card, [{ field: "approval", previous: card.approval && "yes", value: "yes" }], { approval: "given" });
}

function unapproved({ card, caller }: CardView): CardWrite | CardRefusal {
  if (!isManager(caller)) return { kind: "onlyManager" };
  if (!card.approval) return { kind: "notApproved" };
  if (caller.kind === "bot" && card.approval.author.kind === "user") return { kind: "onlyUser" };
  return written(card, [{ field: "approval", previous: "yes", value: null }], { approval: "taken" });
}

function ofUser({ card, caller }: CardView, request: Request<"fix" | "remove">): CardWrite | CardRefusal {
  if (caller.kind !== "user") return { kind: "onlyUser" };
  return request.kind === "fix" ? withValues(card, { isFixed: request.isFixed }) : written(card, [{ field: "removed", previous: null, value: null }], { isRemoved: true });
}

function withReason(decision: CardWrite | CardRefusal, { caller }: CardView, reason = ""): CardWrite | CardRefusal {
  if (decision.kind !== "write" || (caller.kind === "user" && reason.trim() === "")) return decision;
  return problemWithLongText("reason", reason) ?? { ...decision, changes: decision.changes.map((change) => ({ ...change, reason: withPlainLines(reason) })) };
}

export function decideCard(view: CardView, version: number, request: CardRequest): CardWrite | CardRefusal {
  const { card, caller } = view;
  if (card.version !== version) return { kind: "stale", card };
  if (request.kind === "approve") return withReason(approved(view), view, request.reason);
  if (request.kind === "unapprove") return withReason(unapproved(view), view, request.reason);
  if (request.kind === "fix" || request.kind === "remove") return ofUser(view, request);
  if (!mayChange(caller, card)) return { kind: "notYourCard" };
  if (request.kind === "edit") return edited(view, request);
  if (request.kind === "move") return moved(view, request);
  return (request.bot === card.bot ? null : problemWithBot(request.bot, view)) ?? withValues(card, { bot: request.bot });
}

export function decideNewCard(view: BoardView, proposal: CardProposal): CardCreation | TextProblem | BotProblem {
  const { title, details, doneWhen, priority, cardKind, bot, ideaOf } = withPlainTexts(proposal);
  const createdBy = view.caller.kind === "bot" ? view.caller.bot : null;
  const problem = problemWithTexts({ title, details, doneWhen }) ?? problemWithBot(bot, view) ?? problemWithBot(ideaOf, view);
  return problem ?? { kind: "create", card: { title, details, doneWhen, priority, kind: cardKind, bot, createdBy, ideaOf: ideaOf ?? createdBy } };
}

export type Board = ReturnType<typeof createBoard>;

export function createBoard(store: BoardStore, now: () => number) {
  return {
    create: (caller: Caller, proposal: CardProposal) => store.create(proposal.project, caller, (view) => decideNewCard(view, proposal), now()),
    change: (caller: Caller, key: CardKey, version: number, request: CardRequest) => store.change(key, caller, (view) => decideCard(view, version, request), now()),
    comment: (caller: Caller, key: CardKey, text: string): { readonly kind: "commented" } | MissingCard | TextProblem => problemWithLongText("comment", text) ?? store.comment(key, caller, withPlainLines(text), now()),
  };
}
