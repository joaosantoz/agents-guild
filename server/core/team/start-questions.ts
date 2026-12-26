import type { StartQuestion } from "../ports/agent.ts";
import type { SessionStore } from "../ports/sessions.ts";
import type { Session, Terminal, Terminals } from "../ports/terminals.ts";
import { createFollower, type Follower } from "./follower.ts";
import { isSameTerminal, startQuestionKind } from "./rules.ts";
import { terminalOf } from "./seen.ts";
import type { TeamProgram } from "./sessions.ts";

type Asked = { readonly terminal: Session; readonly question: StartQuestion };
type Wait = { readonly bot: number; readonly terminal: Session; readonly questionOn: (screen: string) => StartQuestion | null };

// The questions that an agent asks before it says anything to hc, such as the trust of a folder. Only the user answers them.
export type StartQuestions = {
  // Returns true when the page has something new to say.
  readonly saw: (bot: number, terminal: Session, question: StartQuestion | null) => boolean;
  readonly forget: (bot: number) => void;
  readonly shownIn: (terminals: readonly Terminal[]) => readonly Terminal[];
};

export function createStartQuestions(): StartQuestions {
  const asked = new Map<number, Asked>();

  function shown(terminal: Terminal): Terminal {
    if (terminal.status !== null || !terminal.isLive) return terminal;
    const known = [...asked.values()].find((one) => isSameTerminal(terminal, one.terminal));
    return known ? { ...terminal, status: { state: "blocked", program: null, blockedKind: startQuestionKind, message: known.question } } : terminal;
  }

  return {
    saw: (bot, terminal, question) => {
      const before = asked.get(bot);
      if (question === null) return asked.delete(bot);
      asked.set(bot, { terminal, question });
      return before?.question !== question || before.terminal.createdAtMilliseconds !== terminal.createdAtMilliseconds;
    },
    forget: (bot) => void asked.delete(bot),
    shownIn: (terminals) => (asked.size ? terminals.map(shown) : terminals),
  };
}

export type StartQuestionsOptions = {
  readonly startQuestions: StartQuestions;
  readonly sessions: Pick<SessionStore, "bots" | "bot">;
  readonly programs: ReadonlyMap<string, TeamProgram>;
  readonly terminals: Pick<Terminals, "screen">;
  // The terminals as hc tells them, without the questions.
  readonly listed: () => readonly Terminal[];
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onChange: () => void;
  readonly onError: (bot: number, error: unknown) => void;
};

export function followStartQuestions({ startQuestions, sessions, programs, terminals, listed, after, onChange, onError }: StartQuestionsOptions): Follower {
  function waitOf(id: number): readonly Wait[] {
    const bot = sessions.bot(id);
    const questionOn = programs.get(bot?.agent ?? "")?.agent.startQuestion;
    const terminal = bot?.isOn && questionOn ? terminalOf(bot, listed()) : null;
    return questionOn && terminal?.isLive && terminal.status === null ? [{ bot: id, terminal: terminal.session, questionOn }] : [];
  }

  return createFollower<Wait>({
    pending: () => ([...programs.values()].some(({ agent }) => agent.startQuestion) ? sessions.bots().flatMap(waitOf) : []),
    keyOf: ({ bot }) => bot,
    botOf: ({ bot }) => bot,
    keepOnly: (bot, bots) => {
      if (!bots.includes(bot)) startQuestions.forget(bot);
    },
    look: async ({ bot, terminal, questionOn }) => {
      if (startQuestions.saw(bot, terminal, questionOn(await terminals.screen(terminal.address)))) onChange();
      return false;
    },
    after,
    onError,
  });
}
