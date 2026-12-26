import { mostRunsAsked, type ReplacedRun, type RunState, type RunStatesAnswer } from "../../contract/work.ts";
import { waitLineText } from "../board/wait-text.ts";
import { lineText } from "../board/work.ts";
import type { Ask } from "../connection.ts";
import { timeText } from "../team/queue-text.ts";
import type { Shown } from "./text.ts";

const isReplaced = (work: RunState["work"]): work is ReplacedRun => work.kind === "startedAgain" || work.kind === "cancelled";

export type RunStates = ReadonlyMap<number, RunState>;

// The state of the start that a small card shows, in the words of the Board where the design has no shorter ones.
export function runText({ work, endedAtMilliseconds }: RunState, prefix: string, now: number, isPaused: boolean): string | null {
  if (isReplaced(work)) return null;
  if (work.kind === "done" || work.kind === "donePassed" || work.kind === "doneWithoutCheck") return ["✓ Done", endedAtMilliseconds === undefined ? null : timeText(endedAtMilliseconds, now)].filter(Boolean).join(" · ");
  if (work.kind === "waiting") return `Waiting · since ${timeText(work.sinceMilliseconds, now)}`;
  return (waitLineText(work, prefix, now) ?? lineText(work, now, isPaused))?.text ?? null;
}

export const runsIn = (entries: readonly Shown[]): readonly number[] => [...new Set(entries.flatMap((entry) => (entry.kind === "started" && !entry.card.isRemoved && !entry.states.length ? [entry.card.run] : [])))];

// Null when a part had no answer. The states stay as they were then, until the next look.
export async function readRuns(ask: Ask, bot: number, runs: readonly number[]): Promise<RunStates | null> {
  const parts = Array.from({ length: Math.ceil(runs.length / mostRunsAsked) }, (_, part) => runs.slice(part * mostRunsAsked, (part + 1) * mostRunsAsked));
  try {
    const answers = await Promise.all(
      parts.map(async (part) => {
        const response = await ask(`/api/team/bots/${bot}/runs?runs=${part.join(",")}`);
        return response.ok ? ((await response.json()) as RunStatesAnswer).runs : null;
      }),
    );
    return answers.includes(null) ? null : new Map(answers.flatMap((states) => states ?? []).map((state) => [state.run, state]));
  } catch {
    return null;
  }
}
