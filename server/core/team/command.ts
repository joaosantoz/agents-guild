import { type Address, parseAddress } from "../ports/address.ts";
import type { Processes } from "../ports/processes.ts";
import type { BotMessage, OpenSession, Store } from "../ports/store.ts";
import type { Terminals } from "../ports/terminals.ts";
import { problemWithText } from "./text.ts";

export type Action =
  | { readonly kind: "bots" }
  | { readonly kind: "message"; readonly to: readonly string[]; readonly text: string }
  | { readonly kind: "list" }
  | { readonly kind: "cancel"; readonly message: number };

export type Answer =
  | { readonly kind: "bots"; readonly bots: readonly { readonly name: string; readonly agent: string; readonly description: string; readonly isOn: boolean }[] }
  | { readonly kind: "saved"; readonly message: number; readonly deliveries: BotMessage["deliveries"] }
  | { readonly kind: "messages"; readonly messages: readonly BotMessage[] }
  | { readonly kind: "cancelled"; readonly bots: readonly string[] }
  | { readonly kind: "refused"; readonly reason: string };

export type CommandParts = {
  readonly store: Pick<Store, "openSessions" | "botsBeside" | "saveMessage" | "messagesOf" | "cancelMessage">;
  readonly terminals: Pick<Terminals, "read">;
  readonly processes: Processes;
  readonly now: () => number;
};

export type TeamCommand = (process: number, action: Action) => Promise<Answer>;

const listed = 20;
const refused = (reason: string): Answer => ({ kind: "refused", reason });
const notABot = refused("This command works only in the terminal of a bot of this team that is on.");
const unknownCaller = refused("The server couldn't find out which bot is calling. Nothing was saved. Try again.");

function localAddress({ address }: OpenSession): Address | null {
  const parsed = parseAddress(address);
  return parsed?.machine === null ? parsed : null;
}

export function createTeamCommand({ store, terminals, processes, now }: CommandParts): TeamCommand {
  async function programOf(session: OpenSession): Promise<number | null> {
    const address = localAddress(session);
    const terminal = address && (await terminals.read(address));
    const isTheSame = terminal?.isLive && terminal.session.createdAtMilliseconds === session.terminalCreatedAtMilliseconds;
    return isTheSame ? terminal.processId : null;
  }

  async function sessionOf(process: number): Promise<number | null> {
    const programs = await Promise.all(store.openSessions().map(async (session) => ({ id: session.id, program: await programOf(session) })));
    const line = await processes.parents(process);
    const program = line.find((parent) => programs.some((candidate) => candidate.program === parent));
    return programs.find((candidate) => program !== undefined && candidate.program === program)?.id ?? null;
  }

  function send(session: number, to: readonly string[], text: string): Answer {
    const problem = problemWithText(text);
    if (problem) return refused(problem);
    const saved = store.saveMessage({ session, to, text }, now());
    if (saved.kind === "sessionEnded") return notABot;
    if (saved.kind === "itself") return refused("A bot can't write to itself. Nothing was saved.");
    if (saved.kind === "botNotFound") return refused(`There is no bot ${saved.name} in this project. Nothing was saved.`);
    return saved;
  }

  function cancel(session: number, message: number): Answer {
    const cancelled = store.cancelMessage(session, message, now());
    if (cancelled.kind === "notFound") return refused(`You have no message ${message}.`);
    return cancelled.bots.length ? cancelled : refused(`Message ${message} no longer waits, so it can't be cancelled.`);
  }

  function answerTo(session: number, action: Action): Answer {
    if (action.kind === "bots") return { kind: "bots", bots: store.botsBeside(session).map(({ name, agent, description, isOn }) => ({ name, agent, description, isOn })) };
    if (action.kind === "list") return { kind: "messages", messages: store.messagesOf(session, listed) };
    return action.kind === "cancel" ? cancel(session, action.message) : send(session, action.to, action.text);
  }

  return async (process, action) => {
    const caller = await sessionOf(process).then(
      (session) => ({ session }),
      () => null,
    );
    if (!caller) return unknownCaller;
    return caller.session === null ? notABot : answerTo(caller.session, action);
  };
}
