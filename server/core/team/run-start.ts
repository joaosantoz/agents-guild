import type { BoardStore, CancelView, CardKey, CardWrite, LineKey, RunStart, StartView } from "../ports/board.ts";
import { type BotProblem, type CardRefusal, approved, problemWithBot, problemWithLongText, type TextProblem, valuesOf, written } from "./board.ts";
import { withPlainLines } from "../text.ts";
import { runText } from "./run-text.ts";

export type StartRequest = { readonly request: string; readonly version: number; readonly lastLine: LineKey; readonly missing: string | null };

export type StartRefusal = TextProblem | BotProblem | Extract<CardRefusal, { readonly kind: "stale" | "runOpen" }> | { readonly kind: "noBot" | "cardTooLong" };

const comment = (value: string) => ({ field: "comment", previous: null, value }) as const;

export function decideStart(view: StartView, { version, lastLine, missing }: Omit<StartRequest, "request">): RunStart | StartRefusal {
  const { card, run, history, nameOf, cardPrefix, column, nextRun } = view;
  if (run) return { kind: "runOpen", canCancel: run.canCancel };
  const last = history.at(-1);
  if (card.version !== version || last?.source !== lastLine.source || last.id !== lastLine.id) return { kind: "stale", card };
  if (card.bot === null) return { kind: "noBot" };
  const problem = problemWithBot(card.bot, view) ?? (missing === null ? null : problemWithLongText("comment", missing));
  if (problem) return problem;

  const said = missing === null ? [] : [comment(withPlainLines(missing))];
  const approval = approved(view);
  const isMoving = card.place !== "doing";
  const changes = [
    ...said,
    ...(card.isFixed ? [{ field: "fixed", previous: "true", value: "false" } as const] : []),
    ...(isMoving ? [{ field: "place", previous: card.place, value: "doing" } as const] : []),
    ...(approval.kind === "write" ? approval.changes : []),
  ];
  const toRead = said.map((change) => ({ ...change, source: "change", id: 0, author: { kind: "user" }, reason: null, createdAtMilliseconds: 0 }) as const);
  const text = runText({ key: `${cardPrefix}-${card.number}`, run: nextRun, card, history: [...history, ...toRead], nameOf, needsLastComment: missing !== null });
  if (text === null) return { kind: "cardTooLong" };
  const write = written(card, changes, {
    card: { ...valuesOf(card), place: "doing", isFixed: false },
    approval: approval.kind === "write" ? "given" : "kept",
    order: isMoving ? [...column("doing").map(({ number }) => number), card.number] : null,
  });
  return { kind: "startRun", write, bot: card.bot, text };
}

export function decideCancel({ card, column, left }: CancelView): CardWrite | null {
  const isMoving = left.place !== card.place;
  const isFixing = left.wasFixed && !card.isFixed;
  if (!isMoving && !isFixing) return null;
  const others = column(left.place).map(({ number }) => number).filter((number) => number !== card.number);
  const index = left.before === null ? others.length : others.indexOf(left.before);
  return written(
    card,
    [...(isMoving ? [{ field: "place", previous: card.place, value: left.place } as const] : []), ...(isFixing ? [{ field: "fixed", previous: "false", value: "true" } as const] : [])],
    { card: { ...valuesOf(card), place: left.place, isFixed: card.isFixed || left.wasFixed }, order: isMoving ? others.toSpliced(index, 0, card.number) : null },
  );
}

export function createRuns(store: Pick<BoardStore, "startRun" | "cancelRun">, now: () => number) {
  return {
    start: (key: CardKey, { request, ...asked }: StartRequest) => store.startRun(key, request, (view) => decideStart(view, asked), now()),
    cancel: (key: CardKey, run: number) => store.cancelRun(key, run, decideCancel, now()),
  };
}
