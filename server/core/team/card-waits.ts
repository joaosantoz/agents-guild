import type { BoardStore, Card, CardKey, Place } from "../ports/board.ts";
import type { DoneView, DoneWrite, WaitedCard, WaitStore, WaitView, WaitWrite } from "../ports/card-waits.ts";

export const mostWaitedCards = 20;

export type WaitedState = { readonly state: "missing"; readonly place: Place } | { readonly state: "toConfirm"; readonly doneBy: number } | { readonly state: "done" | "removed" };
export type ShownWait = Pick<WaitedCard, "number" | "title" | "version"> & WaitedState;

type AddRefusal = "stale" | "itself" | "waitedNotFound" | "alreadyThere" | "tooMany" | "circle";
type RemoveRefusal = "stale" | "waitedNotFound";
type ConfirmRefusal = "stale" | "notDone" | "alreadyConfirmed";
type Refusal = AddRefusal | RemoveRefusal | ConfirmRefusal | "cardNotFound";

export type WaitChange = { readonly version: number; readonly card: number };
export type WaitResult = { readonly kind: "changed" | "stale"; readonly card: Card } | { readonly kind: Exclude<Refusal, "stale" | "alreadyConfirmed"> };

export type CardWaits = ReturnType<typeof createCardWaits>;

export function stateOfWaited({ isRemoved, place, lastDone }: Pick<WaitedCard, "isRemoved" | "place" | "lastDone">): WaitedState {
  if (isRemoved) return { state: "removed" };
  if (place !== "done") return { state: "missing", place };
  return lastDone === null || lastDone.byBot === null || lastDone.isConfirmed ? { state: "done" } : { state: "toConfirm", doneBy: lastDone.byBot };
}

export function decideAdd(version: number, view: WaitView): WaitWrite | AddRefusal {
  if (view.version !== version) return "stale";
  if (view.isSameCard) return "itself";
  if (!view.isOnBoard) return "waitedNotFound";
  if (view.isInList) return "alreadyThere";
  if (view.count >= mostWaitedCards) return "tooMany";
  return view.makesCircle ? "circle" : { kind: "add" };
}

export function decideRemove(version: number, view: Pick<WaitView, "version" | "isInList">): WaitWrite | RemoveRefusal {
  if (view.version !== version) return "stale";
  return view.isInList ? { kind: "remove" } : "waitedNotFound";
}

export function decideConfirm(version: number, view: DoneView): DoneWrite | ConfirmRefusal {
  if (view.version !== version) return "stale";
  if (view.place !== "done" || view.lastDone === null) return "notDone";
  return stateOfWaited({ ...view, isRemoved: false }).state === "done" ? "alreadyConfirmed" : { kind: "confirm", change: view.lastDone.change };
}

export function createCardWaits({ board, store, onChange, now }: { readonly board: Pick<BoardStore, "card">; readonly store: WaitStore; readonly onChange: () => void; readonly now: () => number }) {
  function answered(key: CardKey, result: Refusal | "changed" | "confirmed"): WaitResult {
    const isWritten = result === "changed" || result === "confirmed";
    if (isWritten) onChange();
    if (!isWritten && result !== "stale" && result !== "alreadyConfirmed") return { kind: result };
    const card = board.card(key);
    return card ? { kind: result === "stale" ? "stale" : "changed", card } : { kind: "cardNotFound" };
  }

  return {
    waitsFor: (key: CardKey): readonly ShownWait[] => store.waitsFor(key).map(({ number, title, version, ...waited }) => ({ number, title, version, ...stateOfWaited(waited) })),
    add: (key: CardKey, { version, card }: WaitChange) => answered(key, store.change<AddRefusal>(key, card, (view) => decideAdd(version, view), now())),
    remove: (key: CardKey, { version, card }: WaitChange) => answered(key, store.change<RemoveRefusal>(key, card, (view) => decideRemove(version, view), now())),
    confirmDone: (key: CardKey, version: number) => answered(key, store.confirmDone<ConfirmRefusal>(key, (view) => decideConfirm(version, view), now())),
  };
}
