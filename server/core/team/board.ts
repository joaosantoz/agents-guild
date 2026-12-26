import type { BoardCaller, BoardStore, BoardView, Caller, Card, CardCreation, CardKey, CardKind, CardTexts, CardView, CardEpicWrite, CardWrite, Epic, EpicsView, EpicWrite, MissingCard, NewCardView, Place, Priority } from "../ports/board.ts";
import type { OpenRun } from "../ports/runs.ts";
import { runReasons } from "../ports/runs.ts";
import { endWhenCardLeaves } from "./runs.ts";
import { valuesOf, written } from "./card-writes.ts";
import { confirmed, decideRecord } from "./user-approvals.ts";
import { decidePullRequest, type PullRequestRequest } from "./pull-requests.ts";
import { bytesOf, hasControls, withPlainLines } from "../text.ts";

export const longestTitle = 200;
export const longestEpicName = 60;
export const longestCardText = 30_000;

export const doneWithoutCheck = "Done without its Check";

const invisible = /[\p{C}\p{Default_Ignorable_Code_Point}\u2028\u2029\u2800]/u;
const emojis = /\p{RGI_Emoji}/gv;

export type TextProblem = { readonly kind: "textRefused"; readonly field: keyof CardTexts | "comment" | "reason" | "epicName" | "result" | "answer"; readonly problem: "empty" | "tooLong" | "invisibleCharacter" | "controlCharacter" };

export type BotProblem = { readonly kind: "botNotFound" | "botBeingRemoved" | "botArchived"; readonly bot: number };

export type CardRefusal =
  | TextProblem
  | BotProblem
  | { readonly kind: "stale"; readonly card: Card }
  | { readonly kind: "unchanged"; readonly card: Card }
  | { readonly kind: "notYourCard" | "onlyUser" | "onlyManager" | "ownIdea" | "approvedByUser" | "notApproved" | "cardFixed" | "hasCheck" | "notWaiting" }
  | { readonly kind: "runOpen"; readonly canCancel: boolean }
  | { readonly kind: "overFixedCard" | "notInColumn"; readonly number: number };

export type EpicProblem = { readonly kind: "epicNotFound" | "epicNameTaken" | "onlyManager" };

export type EpicRequest =
  | { readonly kind: "create"; readonly name: string }
  | { readonly kind: "rename"; readonly epic: number; readonly name: string }
  | { readonly kind: "remove"; readonly epic: number };

export type CardRequest =
  | ({ readonly kind: "edit" } & Partial<CardTexts & { readonly priority: Priority | null; readonly cardKind: CardKind | null }>)
  | { readonly kind: "assign"; readonly bot: number | null }
  | { readonly kind: "move"; readonly place: Place; readonly before: number | null }
  | { readonly kind: "fix"; readonly isFixed: boolean }
  | { readonly kind: "approve"; readonly reason?: string }
  | { readonly kind: "unapprove"; readonly reason?: string }
  | { readonly kind: "confirmApproval"; readonly change: number }
  | { readonly kind: "remove" };

export type CardProposal = CardTexts & {
  readonly project: number;
  readonly priority: Priority | null;
  readonly cardKind: CardKind | null;
  readonly bot: number | null;
  readonly ideaOf: number | null;
  readonly epic?: number | null;
};

type Request<Kind extends CardRequest["kind"]> = Extract<CardRequest, { readonly kind: Kind }>;
type Values = CardWrite["card"];

const textFields = ["title", "details", "doneWhen"] as const;
const fieldNames = { title: "title", details: "details", doneWhen: "done_when", priority: "priority", kind: "kind", bot: "bot", place: "place", isFixed: "fixed" } as const;

function problemWithLine(field: "title" | "epicName", text: string, longest: number): TextProblem | null {
  const refused = (problem: TextProblem["problem"]): TextProblem => ({ kind: "textRefused", field, problem });
  if (invisible.test(text.replaceAll(emojis, ""))) return refused("invisibleCharacter");
  if (text.trim() === "") return refused("empty");
  return [...text].length > longest ? refused("tooLong") : null;
}

export const problemWithTitle = (title: string): TextProblem | null => problemWithLine("title", title, longestTitle);

export function problemWithLongText(field: Exclude<TextProblem["field"], "title" | "epicName">, text: string): TextProblem | null {
  if (hasControls(text)) return { kind: "textRefused", field, problem: "controlCharacter" };
  if (field !== "details" && field !== "doneWhen" && text.trim() === "") return { kind: "textRefused", field, problem: "empty" };
  return bytesOf(text) > longestCardText ? { kind: "textRefused", field, problem: "tooLong" } : null;
}

const problemWithTexts = ({ title, details, doneWhen }: CardTexts): TextProblem | null => problemWithTitle(title) ?? problemWithLongText("details", details) ?? problemWithLongText("doneWhen", doneWhen);

const withPlainTexts = <Texts extends Partial<CardTexts>>(texts: Texts): Texts => ({ ...texts, ...Object.fromEntries(textFields.flatMap((field) => (texts[field] === undefined ? [] : [[field, withPlainLines(texts[field])]]))) });

export function problemWithBot(bot: number | null, { presenceOf }: Pick<BoardView, "presenceOf">): BotProblem | null {
  if (bot === null) return null;
  const presence = presenceOf(bot);
  if (presence === "present") return null;
  return { kind: ({ missing: "botNotFound", beingRemoved: "botBeingRemoved", archived: "botArchived" } as const)[presence], bot };
}

const isManager = (caller: BoardCaller): boolean => caller.kind === "user" || caller.managesBoard;

const mayChange = (caller: BoardCaller, { createdBy, bot }: Card): boolean => isManager(caller) || (caller.kind === "bot" && [createdBy, bot].includes(caller.bot));

const textOfValue = (value: Values[keyof Values]): string | null => (value === null ? null : String(value));

export function movedToDone({ card, column }: CardView): CardWrite | null {
  if (card.isFixed || card.place !== "doing") return null;
  return written(card, [{ field: "place", previous: card.place, value: "done" }], { card: { ...valuesOf(card), place: "done" }, order: [...column("done").map(({ number }) => number), card.number] });
}

const runOpen = ({ canCancel }: OpenRun): CardRefusal => ({ kind: "runOpen", canCancel });

function leaving({ run }: CardView): CardWrite["run"] {
  const end = endWhenCardLeaves(run);
  return run && end && { run: run.id, end };
}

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

function moved(view: CardView, { place, before }: Request<"move">): CardWrite | CardRefusal {
  const { card, caller, column, run, hasCheck } = view;
  const skipsCheck = hasCheck && place === "done" && card.place !== "done";
  if (caller.kind === "bot" && run) return runOpen(run);
  if (caller.kind === "bot" && card.isFixed) return { kind: "cardFixed" };
  if (caller.kind === "bot" && skipsCheck) return { kind: "hasCheck" };
  const present = column(place);
  const others = present.filter(({ number }) => number !== card.number);
  const index = before === null ? others.length : others.findIndex(({ number }) => number === before);
  if (index === -1) return { kind: "notInColumn", number: before ?? 0 };
  const previous = present.findIndex(({ number }) => number === card.number);
  const passed = others.slice(index, previous === -1 ? undefined : previous).find(({ isFixed }) => isFixed);
  if (caller.kind === "bot" && passed) return { kind: "overFixedCard", number: passed.number };
  const order = others.map(({ number }) => number).toSpliced(index, 0, card.number);
  if (place !== card.place) return written(card, [{ field: "place", previous: card.place, value: place, ...(skipsCheck && { reason: doneWithoutCheck }) }], { card: { ...valuesOf(card), place }, order, run: place === "doing" && !run?.waitsForCards ? null : leaving(view) });
  return index === previous ? { kind: "unchanged", card } : written(card, [{ field: "order", previous: String(previous + 1), value: String(index + 1) }], { order });
}

export function approved({ card, caller }: CardView): CardWrite | CardRefusal {
  if (!isManager(caller)) return { kind: "onlyManager" };
  if (caller.kind === "bot" && card.ideaOf === caller.bot) return { kind: "ownIdea" };
  if (caller.kind === "bot" && card.approval?.author.kind === "user") return { kind: "approvedByUser" };
  const isSame = card.approval?.author.kind === caller.kind && !card.approval.changedSince.length;
  return isSame ? { kind: "unchanged", card } : written(card, [{ field: "approval", previous: card.approval && "yes", value: "yes" }], { approval: "given" });
}

// The bot that waited would receive a text that isn't for it anymore, or that nobody approves.
function waitEnded({ run, caller }: CardView, reason: string): CardWrite["run"] {
  return run?.waitsForCards ? { run: run.id, end: { state: "interrupted", reason, by: caller.kind === "user" ? "user" : "app" } } : null;
}

function unapproved(view: CardView): CardWrite | CardRefusal {
  const { card, caller } = view;
  if (!isManager(caller)) return { kind: "onlyManager" };
  if (!card.approval) return { kind: "notApproved" };
  if (caller.kind === "bot" && card.approval.author.kind === "user") return { kind: "onlyUser" };
  return written(card, [{ field: "approval", previous: "yes", value: null }], { approval: "taken", run: waitEnded(view, runReasons.approvalTaken) });
}

function ofUser(view: CardView, request: Request<"fix" | "remove">): CardWrite | CardRefusal {
  const { card, caller } = view;
  if (caller.kind !== "user") return { kind: "onlyUser" };
  return request.kind === "fix" ? withValues(card, { isFixed: request.isFixed }) : written(card, [{ field: "removed", previous: null, value: null }], { isRemoved: true, run: leaving(view) });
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
  if (request.kind === "confirmApproval") return confirmed(view, request.change);
  if (request.kind === "fix" || request.kind === "remove") return ofUser(view, request);
  if (!mayChange(caller, card)) return { kind: "notYourCard" };
  if (request.kind === "edit") return edited(view, request);
  if (request.kind === "move") return moved(view, request);
  const mayGiveToAnother = caller.kind === "user" && view.run?.waitsForCards;
  if (view.run && request.bot !== card.bot && !mayGiveToAnother) return runOpen(view.run);
  const problem = request.bot === card.bot ? null : problemWithBot(request.bot, view);
  if (problem) return problem;
  const decision = withValues(card, { bot: request.bot });
  return decision.kind === "write" ? { ...decision, run: waitEnded(view, runReasons.botChanged) } : decision;
}

export const epicNameOf = (name: string): string => name.normalize("NFC").replaceAll(/\p{Zs}+/gu, " ").replaceAll(/^ | $/g, "");

export const comparedEpicName = (name: string): string => epicNameOf(name).toLowerCase();

function problemWithEpic({ caller, epics }: EpicsView, epic: number | null): EpicProblem | null {
  if (!isManager(caller)) return { kind: "onlyManager" };
  return epic === null || epics.some(({ id }) => id === epic) ? null : { kind: "epicNotFound" };
}

export function decideEpic(view: EpicsView, request: EpicRequest): EpicWrite | EpicProblem | TextProblem | { readonly kind: "epicUnchanged"; readonly epic: Epic } {
  const epic = request.kind === "create" ? null : request.epic;
  const problem = problemWithEpic(view, epic);
  if (problem) return problem;
  if (request.kind === "remove") return { kind: "removeEpic", epic: request.epic };
  const name = epicNameOf(request.name);
  const sameAs = comparedEpicName(name);
  const refused = problemWithLine("epicName", name, longestEpicName);
  if (refused) return refused;
  if (view.epics.some((other) => other.id !== epic && comparedEpicName(other.name) === sameAs)) return { kind: "epicNameTaken" };
  if (request.kind === "create") return { kind: "createEpic", name, sameAs };
  const same = view.epics.find((other) => other.name === name);
  return same ? { kind: "epicUnchanged", epic: same } : { kind: "renameEpic", epic: request.epic, name, sameAs };
}

export function decideCardEpic(view: EpicsView & { readonly card: Card }, epic: number | null): CardEpicWrite | EpicProblem | { readonly kind: "unchanged"; readonly card: Card } {
  const problem = problemWithEpic(view, epic);
  if (problem) return problem;
  return view.card.epic === epic ? { kind: "unchanged", card: view.card } : { kind: "putInEpic", epic };
}

export function decideNewCard(view: NewCardView, proposal: CardProposal): CardCreation | TextProblem | BotProblem | EpicProblem {
  const { title, details, doneWhen, priority, cardKind, bot, ideaOf, epic = null } = withPlainTexts(proposal);
  const createdBy = view.caller.kind === "bot" ? view.caller.bot : null;
  const problem = problemWithTexts({ title, details, doneWhen }) ?? problemWithBot(bot, view) ?? problemWithBot(ideaOf, view) ?? (epic === null ? null : problemWithEpic(view, epic));
  return problem ?? { kind: "create", card: { title, details, doneWhen, priority, kind: cardKind, bot, createdBy, ideaOf: ideaOf ?? createdBy }, epic };
}

export type Board = ReturnType<typeof createBoard>;

export function createBoard(store: BoardStore, now: () => number) {
  return {
    create: (caller: Caller, proposal: CardProposal) => store.create(proposal.project, caller, (view) => decideNewCard(view, proposal), now()),
    change: (caller: Caller, key: CardKey, version: number, request: CardRequest) => store.change(key, caller, (view) => decideCard(view, version, request), now()),
    record: (bot: number, key: CardKey, version: number, message: number) => store.recordApproval(key, bot, message, (view) => decideRecord(view, version), now()),
    changeEpic: (caller: Caller, project: number, request: EpicRequest) => store.changeEpic(project, caller, (view) => decideEpic(view, request), now()),
    putInEpic: (caller: Caller, key: CardKey, epic: number | null) => store.putInEpic(key, caller, (view) => decideCardEpic(view, epic), now()),
    comment: (caller: Caller, key: CardKey, text: string): { readonly kind: "commented" } | MissingCard | TextProblem => problemWithLongText("comment", text) ?? store.comment(key, caller, withPlainLines(text), now()),
    tellPullRequest: (key: CardKey, request: PullRequestRequest) => {
      const reason = request.reason === null ? null : withPlainLines(request.reason);
      return (reason === null ? null : problemWithLongText("reason", reason)) ?? store.tellPullRequest(key, request.bot, (history) => decidePullRequest(history, { ...request, reason }), now());
    },
  };
}
