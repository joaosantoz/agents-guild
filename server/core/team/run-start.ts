import type { BoardStore, CancelView, CardKey, CardWrite, LineKey, RunStart, StartView } from "../ports/board.ts";
import { type BotProblem, type CardRefusal, approved, problemWithBot, problemWithLongText, type TextProblem } from "./board.ts";
import { valuesOf, written } from "./card-writes.ts";
import { withPlainLines } from "../text.ts";
import type { SavedCheck } from "../ports/card-checks.ts";
import { type RunEnd, runReasons } from "../ports/runs.ts";
import { stateOfCheck } from "./card-checks.ts";
import { stateOfWaited } from "./card-waits.ts";
import { failuresToSay } from "./run-counts.ts";
import { runText } from "./run-text.ts";

export type StartRequest = { readonly request: string; readonly version: number; readonly lastLine: LineKey; readonly check: number | null; readonly missing: string | null; readonly wasCut?: boolean };

export type StartRefusal = TextProblem | BotProblem | Extract<CardRefusal, { readonly kind: "stale" | "runOpen" }> | { readonly kind: "noBot" | "cardTooLong" | "checkChanged" | "checkNotConfirmed" };

const startedAgain: RunEnd = { state: "cancelled", reason: runReasons.startedAgain, by: "user" };

export function problemWithCheckAtStart(check: SavedCheck | null, seen: number | null, identity: string | null): { readonly kind: "checkChanged" | "checkNotConfirmed" } | null {
  if ((check?.id ?? null) !== seen) return { kind: "checkChanged" };
  return check === null || stateOfCheck(check, identity) === "ready" ? null : { kind: "checkNotConfirmed" };
}

const comment = (value: string) => ({ field: "comment", previous: null, value }) as const;

export function decideStart(view: StartView, { version, lastLine, check, missing, wasCut = false }: Omit<StartRequest, "request">, identityOf: (folder: string) => string | null, team: string): RunStart | StartRefusal {
  const { card, run, history, nameOf, cardPrefix, column, nextRun } = view;
  if (run && run.check !== "needs user") return { kind: "runOpen", canCancel: run.canCancel };
  const last = history.at(-1);
  if (card.version !== version || last?.source !== lastLine.source || last.id !== lastLine.id || (wasCut && card.place !== "doing")) return { kind: "stale", card };
  if (card.bot === null) return { kind: "noBot" };
  const problem = problemWithBot(card.bot, view) ?? (missing === null ? null : problemWithLongText("comment", missing)) ?? problemWithCheckAtStart(view.check, check, view.botFolder === null ? null : identityOf(view.botFolder));
  if (problem) return problem;

  const said = missing === null ? [] : [comment(withPlainLines(missing))];
  const approval = approved(view);
  const waits = !view.waitsFor.every((waited) => stateOfWaited(waited).state === "done");
  const isMoving = !waits && card.place !== "doing";
  const changes = [
    ...said,
    ...(card.isFixed && !waits ? [{ field: "fixed", previous: "true", value: "false" } as const] : []),
    ...(isMoving ? [{ field: "place", previous: card.place, value: "doing" } as const] : []),
    ...(approval.kind === "write" ? approval.changes : []),
  ];
  const toRead = said.map((change) => ({ ...change, source: "change", id: 0, author: { kind: "user" }, reason: null, createdAtMilliseconds: 0 }) as const);
  const text = runText({ team, key: `${cardPrefix}-${card.number}`, run: nextRun, card, history: [...history, ...toRead], nameOf, needsLastComment: missing !== null, wasCut, lastCheck: view.lastCheck, allowsWorktree: view.check?.allowsWorktree ?? false, failures: failuresToSay(view.endedRuns) });
  if (text === null) return { kind: "cardTooLong" };
  const write = written(card, changes, {
    card: waits ? valuesOf(card) : { ...valuesOf(card), place: "doing", isFixed: false },
    approval: approval.kind === "write" ? "given" : "kept",
    order: isMoving ? [...column("doing").map(({ number }) => number), card.number] : null,
    run: run && { run: run.id, end: startedAgain },
  });
  return { kind: "startRun", write, bot: card.bot, check, text, waits };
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
    { card: { ...valuesOf(card), place: left.place, isFixed: card.isFixed || left.wasFixed }, order: isMoving ? others.toSpliced(index, 0, card.number) : null, isReturn: isMoving },
  );
}

export function createRuns(store: Pick<BoardStore, "startRun" | "cancelRun">, now: () => number, identityOf: (folder: string) => string | null, team: string) {
  return {
    // What a start would answer now, without starting. Null when it would start.
    refusalOf: (key: CardKey, { request, ...asked }: StartRequest): string | null => {
      const answer = store.startRun(key, request, (view) => {
        const decision = decideStart(view, asked, identityOf, team);
        return decision.kind === "startRun" ? { kind: "wouldStart" as const } : decision;
      }, now());
      return answer.kind === "wouldStart" ? null : answer.kind;
    },
    start: (key: CardKey, { request, ...asked }: StartRequest) => store.startRun(key, request, (view) => decideStart(view, asked, identityOf, team), now()),
    cancel: (key: CardKey, run: number) => store.cancelRun(key, run, now()),
  };
}
