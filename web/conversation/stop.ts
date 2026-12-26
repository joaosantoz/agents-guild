import type { ConversationEntry } from "../../contract/conversation.ts";
import type { StopTurnAnswer } from "../../contract/team.ts";
import type { Sent } from "../team/requests.ts";

export type StopNote = { readonly kind: "ended" | "anotherTurn" | "notSure" | "lost" } | { readonly kind: "refused"; readonly message: string };
// "stop" is the name of the turn that can be stopped now.
export type Place = { readonly stop: string | null; readonly state: string };
type Attempt = { readonly turn: string } & (
  | { readonly kind: "sending" | "pressed" }
  // "seen" is the turn that the page showed after the one that was stopped.
  | { readonly kind: "note"; readonly note: StopNote; readonly state: string; readonly seen: string | null }
);
export type LastStop = { readonly entry: string; readonly isLast: boolean };

type Cell<Value> = { value: Value };
type StopOptions = {
  readonly request: (turn: string) => Promise<Sent<StopTurnAnswer>>;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly cell: <Value>(first: Value) => Cell<Value>;
};

const longestEnd = 5000;
const longestAnswer = 15_000;
const nothing = (): void => {};

const isStillTrue = ({ turn, note, state, seen }: Extract<Attempt, { readonly kind: "note" }>, place: Place): boolean => {
  if (note.kind === "ended") return place.state === state && (place.stop === null || place.stop === turn);
  if (note.kind === "anotherTurn") return seen === null ? place.state === state : place.stop === seen;
  return place.stop === turn;
};

// Each request has the turn that the page showed at the click, and only the answer to the last one changes what the page says.
export function createStop({ request, after, cell }: StopOptions) {
  const attempt = cell<Attempt | null>(null);
  let place: Place = { stop: null, state: "" };
  let presses = 0;
  let cancel = nothing;

  function set(next: Attempt | null): void {
    cancel();
    cancel = nothing;
    attempt.value = next;
  }

  function say(turn: string, note: StopNote): void {
    const seen = place.stop === turn ? null : place.stop;
    const next = { kind: "note", turn, note, state: place.state, seen } as const;
    set(isStillTrue(next, place) ? next : null);
    // The other turn can end before the page sees it.
    if (note.kind === "anotherTurn" && seen === null) cancel = after(longestEnd, () => set(null));
  }

  function settle(turn: string, sent: Sent<StopTurnAnswer>): void {
    if (sent.kind === "refused") return say(turn, sent.refusal.code === "no_answer" ? { kind: "lost" } : { kind: "refused", message: sent.refusal.message });
    const { kind } = sent.answer;
    if (kind === "ended" || kind === "anotherTurn") return say(turn, { kind });
    if (place.stop !== turn) return set(null);
    set({ kind: "pressed", turn });
    cancel = after(longestEnd, () => say(turn, { kind: "notSure" }));
  }

  async function press(turn: string): Promise<void> {
    const current = attempt.value;
    if (place.stop !== turn || (current?.turn === turn && current.kind !== "note")) return;
    presses += 1;
    const own = presses;
    set({ kind: "sending", turn });
    cancel = after(longestAnswer, () => {
      presses += 1;
      say(turn, { kind: "lost" });
    });
    const sent = await request(turn);
    if (own === presses) settle(turn, sent);
  }

  function follow(next: Place): void {
    place = next;
    const current = attempt.value;
    if (current?.kind === "pressed" && next.stop !== current.turn) set(null);
    if (current?.kind !== "note") return;
    if (current.note.kind === "anotherTurn" && current.seen === null && next.stop !== null && next.stop !== current.turn) return set({ ...current, seen: next.stop });
    if (!isStillTrue(current, next)) set(null);
  }

  return {
    attempt,
    press,
    follow,
    end: (): void => {
      presses += 1;
      set(null);
    },
  };
}

export function noteText(note: StopNote, name: string): string {
  if (note.kind === "refused") return note.message;
  return {
    ended: `${name} had already finished.`,
    anotherTurn: `${name} had already finished that. Now it works on another message.`,
    notSure: `It isn't sure that ${name} stopped.`,
    lost: `The server didn't answer. Look at ${name} before you try again.`,
  }[note.kind];
}

export const stoppedText = (name: string): string => `You stopped ${name}.`;

export function lastStopOf(entries: readonly ConversationEntry[]): LastStop | null {
  const index = entries.findLastIndex((entry) => entry.kind === "ended" && entry.stoppedByUser !== undefined);
  const entry = entries[index];
  return entry ? { entry: entry.id, isLast: index === entries.length - 1 } : null;
}
