import type { CancelReminderAnswer, ReminderView } from "../../contract/reminders.ts";
import type { Sent } from "../team/requests.ts";

type Cell<Value> = { value: Value };
export type Said = { readonly kind: "cancelled"; readonly reminder: ReminderView } | { readonly kind: "gone" } | { readonly kind: "problem"; readonly text: string; readonly isWarning: boolean };
export type ReminderRow = { readonly reminder: ReminderView; readonly isCancelled: boolean; readonly said: Extract<Said, { readonly kind: "problem" }> | null };

export type CancelOptions = {
  readonly request: (reminder: number) => Promise<Sent<CancelReminderAnswer>>;
  readonly after: (milliseconds: number, work: () => void) => () => void;
  readonly cell: <Value>(value: Value) => Cell<Value>;
};

const slow = 1000;
const lostText = "The server didn't answer. It is safe to try again.";
const sentText = "It was already sent.";

function saidOf(sent: Sent<CancelReminderAnswer>, reminder: ReminderView): Said {
  if (sent.kind === "refused") return { kind: "problem", text: sent.refusal.code === "no_answer" ? lostText : sent.refusal.message, isWarning: true };
  if (sent.answer.kind === "alreadySent") return { kind: "problem", text: sentText, isWarning: false };
  return sent.answer.kind === "cancelled" ? { kind: "cancelled", reminder } : { kind: "gone" };
}

// What was cancelled stays in its place, as a text, until the profile closes.
export function createCancel({ request, after, cell }: CancelOptions) {
  const said = cell<ReadonlyMap<number, Said>>(new Map());
  const slowOne = cell<number | null>(null);
  const sending = new Set<number>();

  // True when the row left, so the focus has to go on.
  async function cancel(reminder: ReminderView): Promise<boolean> {
    const { id } = reminder;
    if (sending.size) return false;
    sending.add(id);
    said.value = new Map([...said.value].filter(([one]) => one !== id));
    const stop = after(slow, () => (slowOne.value = id));
    const sent = await request(id);
    stop();
    slowOne.value = null;
    sending.delete(id);
    const next = saidOf(sent, reminder);
    said.value = new Map([...said.value, [id, next]]);
    return next.kind !== "problem";
  }

  function rowsOf(waiting: readonly ReminderView[]): readonly ReminderRow[] {
    const here = waiting.flatMap((reminder): readonly ReminderRow[] => {
      const own = said.value.get(reminder.id);
      if (own?.kind === "cancelled" || own?.kind === "gone") return [];
      return [{ reminder, isCancelled: false, said: own ?? null }];
    });
    const cancelled = [...said.value.values()].flatMap((own) => (own.kind === "cancelled" ? [{ reminder: own.reminder, isCancelled: true, said: null }] : []));
    return [...here, ...cancelled].toSorted((first, second) => first.reminder.dueAtMilliseconds - second.reminder.dueAtMilliseconds || first.reminder.id - second.reminder.id);
  }

  return { slowOne: slowOne as Readonly<Cell<number | null>>, cancel, rowsOf };
}
