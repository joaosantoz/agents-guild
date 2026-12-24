import { parseAddress } from "../ports/address.ts";
import type { Terminals } from "../ports/terminals.ts";
import type { Changes, Worktrees } from "../ports/worktrees.ts";
import { labels } from "../agents/view.ts";

export type ChangesOptions = {
  readonly terminals: Pick<Terminals, "read">;
  readonly worktrees: Pick<Worktrees, "changesSince">;
};

// The folder and the base come from the terminal of the task, never from whoever asks.
export function createChanges({ terminals, worktrees }: ChangesOptions) {
  return async (address: string, createdAtMilliseconds: number): Promise<Changes | null> => {
    const parsed = parseAddress(address);
    const terminal = parsed && (await terminals.read(parsed));
    if (!terminal || terminal.session.createdAtMilliseconds !== createdAtMilliseconds || terminal.labels[labels.branch] === undefined) return null;
    const base = terminal.labels[labels.base];
    return base === undefined ? { kind: "unknownBase" } : worktrees.changesSince(terminal.session.address.machine, terminal.directory, base);
  };
}
