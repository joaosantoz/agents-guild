import type { Processes } from "../ports/processes.ts";
import type { SessionStore } from "../ports/sessions.ts";
import type { Session, Terminals } from "../ports/terminals.ts";

export type CallersOptions = {
  readonly sessions: Pick<SessionStore, "bots" | "bot">;
  readonly terminals: Pick<Terminals, "read">;
  readonly processes: Pick<Processes, "parents">;
};

// "isDirect" says that the program of the terminal started the process itself.
export type Caller = { readonly bot: number; readonly session: number; readonly isDirect: boolean };

export function createCallers({ sessions, terminals, processes }: CallersOptions): (process: number) => Promise<Caller | null> {
  async function programOf({ address, createdAtMilliseconds }: Session): Promise<number | null> {
    const terminal = address.machine === null ? await terminals.read(address) : null;
    const isTheSame = terminal?.isLive && terminal.session.createdAtMilliseconds === createdAtMilliseconds;
    return isTheSame ? terminal.processId : null;
  }

  return async (process) => {
    const open = sessions.bots().flatMap((bot) => {
      const session = sessions.bot(bot)?.session;
      return session ? [{ bot, session }] : [];
    });
    const programs = await Promise.all(open.map(async ({ bot, session: { id, terminal } }) => ({ bot, session: id, program: terminal && (await programOf(terminal)) })));
    const line = await processes.parents(process);
    const program = line.find((parent) => programs.some((candidate) => candidate.program === parent));
    const caller = programs.find((candidate) => program !== undefined && candidate.program === program);
    return caller ? { bot: caller.bot, session: caller.session, isDirect: line[1] === program } : null;
  };
}
