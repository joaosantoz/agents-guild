import type { AwayView } from "../../contract/away.ts";

export type Away = { readonly view: AwayView | null; readonly isUnreadable: boolean };
export const nothingRead: Away = { view: null, isUnreadable: false };

export const endedIn = ({ view }: Away): number => (view?.bots ?? []).reduce((sum, { ended }) => sum + ended.length, 0);

// One reading at a time, so an older answer never takes the place of a newer one.
export function createAwayReading(request: () => Promise<AwayView | null>, onChange: (away: Away) => void) {
  let shown = nothingRead;
  let work: Promise<void> | null = null;
  let isAskedAgain = false;

  async function read(): Promise<void> {
    do {
      isAskedAgain = false;
      const view = await request();
      // What was read before is still true.
      shown = { view: view ?? shown.view, isUnreadable: view === null && shown.view === null };
      onChange(shown);
    } while (isAskedAgain);
    work = null;
  }

  const refresh = (): Promise<void> => {
    isAskedAgain = work !== null;
    work ??= read();
    return work;
  };

  return {
    refresh,
    absenceEnded: (at: number | null): Promise<void> => ((shown.view?.absence?.endedAtMilliseconds ?? null) === at && shown.view ? Promise.resolve() : refresh()),
  };
}
