import type { SearchAnswer, SearchResult } from "../../contract/search.ts";
import type { SearchRequests } from "./requests.ts";

export type Box<Value> = { value: Value };

export type Finding = {
  readonly text: string;
  readonly answer: SearchAnswer | null;
  readonly problem: string;
  readonly selected: number;
};

export const longestWaitMilliseconds = 5000;
export const repeatAfterMilliseconds = 500;

const nothing: Finding = { text: "", answer: null, problem: "", selected: 0 };
const tooLate = "The server is taking too long to answer.";

export type SearchModel = ReturnType<typeof createSearchModel>;

export function createSearchModel(find: SearchRequests["find"], after: (milliseconds: number, run: () => void) => () => void, box: <Value>(value: Value) => Box<Value>) {
  const project = box<number | null>(null);
  const finding = box<Finding>(nothing);
  let asked = 0;
  let isAsking = false;
  let isChanged = false;
  let cancelRepeat: (() => void) | null = null;

  async function ask(isRepeat = false): Promise<void> {
    cancelRepeat?.();
    const [ofProject, { text }] = [project.value, finding.value];
    asked += 1;
    const current = asked;
    isAsking = false;
    if (ofProject === null || !text.trim()) return;
    isAsking = true;
    isChanged = false;
    const cancel = after(longestWaitMilliseconds, () => {
      if (current === asked) ended(isRepeat ? {} : { problem: tooLate, answer: null });
    });
    const sent = await find(ofProject, text);
    cancel();
    if (current !== asked) return;
    if (sent.kind === "refused") return ended(isRepeat ? {} : { problem: sent.message, answer: null });
    const mustRepeat = !isChanged && !sent.answer.isComplete;
    ended({ problem: "", answer: { ...sent.answer, text }, selected: isRepeat ? placeIn(sent.answer.results) : 0 });
    if (mustRepeat) cancelRepeat = after(repeatAfterMilliseconds, () => void ask(true));
  }

  // The user can already be on a result, and another one can come before it.
  function placeIn(next: readonly SearchResult[]): number {
    const chosen = results()[finding.value.selected];
    return Math.max(0, next.findIndex(({ kind, id }) => kind === chosen?.kind && id === chosen.id));
  }

  function ended(changes: Partial<Finding>): void {
    asked += 1;
    isAsking = false;
    if (!isChanged) finding.value = { ...finding.value, ...changes };
    else void ask();
  }

  const results = (): readonly SearchResult[] => finding.value.answer?.results ?? [];
  const isCurrent = () => finding.value.answer?.text === finding.value.text;

  return {
    project,
    finding,
    isCurrent,

    write: (text: string): void => {
      finding.value = text.trim() ? { ...finding.value, text } : { ...nothing, text };
      isChanged = true;
      if (!isAsking) void ask();
    },

    choose: (next: number): void => {
      if (project.value === next) return;
      project.value = next;
      finding.value = { ...nothing, text: finding.value.text };
      void ask();
    },

    askAgain: (): Promise<void> => ask(),

    close: (): void => {
      asked += 1;
      cancelRepeat?.();
    },

    move: (by: number): void => {
      const last = results().length - 1;
      finding.value = { ...finding.value, selected: Math.max(0, Math.min(last, finding.value.selected + by)) };
    },

    toOpen: (): SearchResult | null => (isCurrent() ? (results()[finding.value.selected] ?? null) : null),
  };
}
