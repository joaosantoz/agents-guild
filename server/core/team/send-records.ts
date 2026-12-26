import type { Delivery } from "../ports/deliveries.ts";
import type { BoxAtEnd, Reading, SendRecord, SendRecordStore, UseOfTerminal } from "../ports/send-records.ts";
import type { SendEnding, Session, Terminal } from "../ports/terminals.ts";

export type SendRecords = {
  readonly began: (delivery: Delivery, terminal: Terminal, readAtMilliseconds: number) => void;
  readonly ended: (delivery: Delivery, session: Session, ending: SendEnding) => void;
  readonly read: (delivery: Delivery, terminal: Terminal | null, readAtMilliseconds: number) => void;
  readonly changed: (before: Delivery, after: Delivery) => void;
};

export type SendRecordsOptions = {
  readonly store: SendRecordStore;
  readonly pageUse: (session: Session) => UseOfTerminal;
  readonly boxOf: (session: Session) => BoxAtEnd;
  readonly now: () => number;
  readonly onError: (error: unknown) => void;
};

const mostOpen = 200;

const markOf = ({ marks }: Delivery): string => marks.at(-1)?.text ?? "";
const readingOf = (terminal: Terminal | null, atMilliseconds: number): Reading => ({ atMilliseconds, state: terminal?.status?.state ?? null, turn: terminal?.turn ?? null });

// It only watches the sends: an error here is told, and never reaches the queue.
export function createSendRecords({ store, pageUse, boxOf, now, onError }: SendRecordsOptions): SendRecords {
  const open = new Map<string, SendRecord>();

  function safely(run: () => void): void {
    try {
      run();
    } catch (error) {
      onError(error);
    }
  }

  function add(delivery: Delivery, more: (known: SendRecord) => Partial<SendRecord>): void {
    const known = open.get(markOf(delivery));
    if (known) open.set(markOf(delivery), { ...known, ...more(known) });
  }

  return {
    began: (delivery, terminal, readAtMilliseconds) =>
      safely(() => {
        open.set(markOf(delivery), { beganAtMilliseconds: now(), before: readingOf(terminal, readAtMilliseconds), endedAtMilliseconds: null, ending: null, page: null, box: null, after: null });
        if (open.size > mostOpen) open.delete(open.keys().next().value ?? "");
      }),
    ended: (delivery, session, ending) =>
      safely(() => add(delivery, () => {
        const { wasStopped, hasTypedText } = boxOf(session);
        return { endedAtMilliseconds: now(), ending, page: pageUse(session), box: { wasStopped, hasTypedText } };
      })),
    read: (delivery, terminal, readAtMilliseconds) => safely(() => add(delivery, ({ endedAtMilliseconds, after }) => (endedAtMilliseconds === null || after ? {} : { after: readingOf(terminal, readAtMilliseconds) }))),
    changed: (before, after) =>
      safely(() => {
        if (after.state === "sending") return;
        const mark = markOf(before);
        const record = open.get(mark) ?? null;
        open.delete(mark);
        if (before.state === "sending" && after.state === "unconfirmed") store.save(mark, before.id, record, now());
      }),
  };
}
