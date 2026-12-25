import type { UsageView } from "../../contract/usage.ts";
import type { Sent } from "./requests.ts";

export type Reading = { readonly view: UsageView | null; readonly now: number; readonly problem: string | null };

export const nothingRead: Reading = { view: null, now: 0, problem: null };

// The hours are compared with the clock of the server, which goes on from its last answer. The clock of the browser can be wrong.
export function createReading(request: () => Promise<Sent>, elapsed: () => number, onReading: (reading: Reading) => void) {
  let shown = nothingRead;
  let arrivedAt = 0;
  let work: Promise<void> | null = null;
  let isAskedAgain = false;

  const now = () => (shown.view ? shown.view.nowMilliseconds + elapsed() - arrivedAt : 0);

  async function read(): Promise<void> {
    do {
      isAskedAgain = false;
      const sent = await request();
      if (sent.kind === "done") arrivedAt = elapsed();
      shown = sent.kind === "done" ? { view: sent.answer, now: 0, problem: null } : { ...shown, problem: sent.message };
      shown = { ...shown, now: now() };
      onReading(shown);
    } while (isAskedAgain);
    work = null;
  }

  return {
    refresh: (): Promise<void> => {
      isAskedAgain = work !== null;
      work ??= read();
      return work;
    },
    tick: (): void => {
      shown = { ...shown, now: now() };
      onReading(shown);
    },
  };
}
