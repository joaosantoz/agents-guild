import type { BoardStore, Card, CardKey, Place } from "../ports/board.ts";
import type { DoneView, DoneWrite, NamedWait, WaitedCard, WaitingCard, WaitStore, WaitView, WaitWrite } from "../ports/card-waits.ts";

export const mostWaitedCards = 20;

export type WaitedState = { readonly state: "missing"; readonly place: Place } | { readonly state: "toConfirm"; readonly doneBy: number } | { readonly state: "done" | "removed" };

type AddRefusal = "stale" | "itself" | "waitedNotFound" | "alreadyThere" | "tooMany" | "circle";
type RemoveRefusal = "stale" | "waitedNotFound";
type ConfirmRefusal = "stale" | "notDone" | "alreadyConfirmed";
type Refusal = AddRefusal | RemoveRefusal | ConfirmRefusal | "cardNotFound";

export type OpenWait = Pick<WaitedCard, "number" | "title" | "version"> & { readonly startsIfRemoved: boolean } & (Exclude<WaitedState, { readonly state: "toConfirm" }> | (Extract<WaitedState, { readonly state: "toConfirm" }> & { readonly startsIfConfirmed: readonly number[] }));

export type WaitChange = { readonly version: number; readonly card: number };
export type WaitResult = { readonly kind: "changed" | "stale"; readonly card: Card } | { readonly kind: Exclude<Refusal, "stale" | "alreadyConfirmed"> };

export type CardWaits = ReturnType<typeof createCardWaits>;

export function stateOfWaited({ isRemoved, place, isStartedAgain, lastDone }: Pick<WaitedCard, "isRemoved" | "place" | "isStartedAgain" | "lastDone">): WaitedState {
  if (isRemoved) return { state: "removed" };
  if (place !== "done" || isStartedAgain || lastDone === null) return { state: "missing", place };
  return lastDone.byBot === null || lastDone.isConfirmed ? { state: "done" } : { state: "toConfirm", doneBy: lastDone.byBot };
}

export function decideAdd(version: number, view: WaitView): WaitWrite | AddRefusal {
  if (view.version !== version) return "stale";
  return problemWithWait(view) ?? (view.isInList ? "alreadyThere" : { kind: "add" });
}

// A card that is already in the list closes no circle and takes no new place.
export function problemWithWait(view: Omit<WaitView, "version">): "itself" | "waitedNotFound" | "tooMany" | "circle" | null {
  if (view.isSameCard) return "itself";
  if (!view.isOnBoard) return "waitedNotFound";
  if (view.isInList) return null;
  if (view.count >= mostWaitedCards) return "tooMany";
  return view.makesCircle ? "circle" : null;
}

export const isWaitOver = ({ waited }: Pick<NamedWait, "waited">): boolean => waited !== null && isDone(waited);

export function decideRemove(version: number, view: Pick<WaitView, "version" | "isInList">): WaitWrite | RemoveRefusal {
  if (view.version !== version) return "stale";
  return view.isInList ? { kind: "remove" } : "waitedNotFound";
}

export function decideConfirm(version: number, view: DoneView): DoneWrite | ConfirmRefusal {
  if (view.version !== version) return "stale";
  if (view.lastDone === null) return "notDone";
  return stateOfWaited({ ...view, isRemoved: false, isStartedAgain: false }).state === "done" ? "alreadyConfirmed" : { kind: "confirm", change: view.lastDone.change };
}

const isDone = (card: WaitedCard): boolean => stateOfWaited(card).state === "done";
const needsOnly = ({ waitsFor }: WaitingCard, number: number): boolean => waitsFor.some((card) => card.number === number) && waitsFor.every((card) => card.number === number || isDone(card));

export function openWaits(key: CardKey, list: readonly WaitedCard[], waiting: readonly WaitingCard[]): { readonly waitsFor: readonly OpenWait[]; readonly startedWaitingForIt: number } {
  const own = waiting.find(({ number }) => number === key.number);
  return {
    startedWaitingForIt: waiting.filter(({ waitsFor }) => waitsFor.some(({ number }) => number === key.number)).length,
    waitsFor: list.map((card) => {
      const { number, title, version } = card;
      const state = stateOfWaited(card);
      const shown = { number, title, version, startsIfRemoved: own !== undefined && needsOnly(own, number) };
      return state.state === "toConfirm" ? { ...shown, ...state, startsIfConfirmed: waiting.filter((other) => needsOnly(other, number)).map((other) => other.number) } : { ...shown, ...state };
    }),
  };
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
    open: (key: CardKey) => openWaits(key, store.waitsFor(key), store.waiting(key.project)),
    add: (key: CardKey, { version, card }: WaitChange) => answered(key, store.change<AddRefusal>(key, card, (view) => decideAdd(version, view), now())),
    remove: (key: CardKey, { version, card }: WaitChange) => answered(key, store.change<RemoveRefusal>(key, card, (view) => decideRemove(version, view), now())),
    confirmDone: (key: CardKey, version: number) => answered(key, store.confirmDone<ConfirmRefusal>(key, (view) => decideConfirm(version, view), now())),
  };
}
