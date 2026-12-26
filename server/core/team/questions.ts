import type { AnsweredPart, Conversations, Entry } from "../ports/conversations.ts";
import type { Answers, AskedPart, HookReply, PermissionReader } from "../ports/permissions.ts";
import type { QuestionAnswerStore } from "../ports/question-answers.ts";
import type { SessionStore } from "../ports/sessions.ts";
import type { Terminal } from "../ports/terminals.ts";
import type { Caller } from "./callers.ts";
import { answersTo, areSameAnswers, areSameQuestions, type PartAnswer, partsOf } from "./question-answers.ts";
import { isSameTerminal } from "./rules.ts";

const longestInput = 64 * 1024;
// Claude Code opens one hook for each question of a turn, at once.
const mostOfBot = 10;
// The conversation gets the answer a moment after the terminal leaves the question.
const looks = [250, 250, 500, 1000, 2000, 3000, 3000];
const looksAgainAfter = 30_000;

export type Hook = { reply: ((answer: HookReply) => void) | null; endedAtMilliseconds: number | null };

export type OpenQuestion = {
  readonly request: string;
  readonly askedAtMilliseconds: number;
  readonly parts: number;
  readonly answer: { readonly kind: "here" | "waitEnded" } | { readonly kind: "sent"; readonly atMilliseconds: number };
};

export type ClosedQuestion = { readonly request: string; readonly closedAtMilliseconds: number; readonly how: "answeredHere" | "answeredInTerminal" | "notKnown" };

export type QuestionsView = {
  readonly place: ReturnType<PermissionReader["questionPlaceOf"]> | "off" | "agentCannot";
  readonly open: OpenQuestion | null;
  readonly last: ClosedQuestion | null;
};

export type QuestionText = { readonly request: string; readonly input: string; readonly parts: readonly AskedPart[] };

export type QuestionAnswered =
  | { readonly kind: "sent" | "closed" | "anotherInput" | "notAnAnswer" }
  | { readonly kind: "alreadyAnswered"; readonly from: "page" | "terminal" | "sent"; readonly answers: readonly AnsweredPart[] };

export type ArrivedQuestion = { readonly caller: Caller; readonly reader: PermissionReader; readonly parts: readonly AskedPart[] | null; readonly input: string; readonly hook: Hook };

export type Questions = {
  readonly arrive: (question: ArrivedQuestion) => void;
  readonly hungUp: (hook: Hook) => void;
  readonly viewOf: (bot: number, session: number | null, agent: string, terminal: Terminal | null) => QuestionsView;
  readonly textOf: (bot: number, request: string) => QuestionText | null;
  readonly answer: (bot: number, request: string, input: string, given: readonly PartAnswer[]) => QuestionAnswered;
  readonly terminalsChanged: () => void;
};

export type QuestionsOptions = {
  readonly isOn: boolean;
  readonly readers: ReadonlyMap<string, PermissionReader>;
  readonly programs: ReadonlyMap<string, { readonly conversations?: Pick<Conversations, "readPage"> }>;
  readonly sessions: Pick<SessionStore, "bot" | "lastConversation">;
  readonly store: Pick<QuestionAnswerStore, "save">;
  readonly listed: () => readonly Terminal[];
  readonly newRequest: () => string;
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onChange: () => void;
  readonly onError: (error: unknown) => void;
};

type Request = {
  readonly id: string;
  readonly input: string;
  readonly parts: readonly AskedPart[];
  readonly reader: PermissionReader;
  readonly askedAtMilliseconds: number;
  readonly hook: Hook;
  readonly sent: { readonly answers: Answers; readonly atMilliseconds: number } | null;
};

type Closed = ClosedQuestion & { readonly answers: readonly AnsweredPart[] };

type BotQuestions = {
  readonly session: number;
  readonly requests: readonly Request[];
  readonly last: Closed | null;
  // How far the conversation was read.
  readonly read: { readonly conversation: string; readonly position: string } | null;
  readonly changedAtMilliseconds: number | null;
};

type Looking = { cancel: (() => void) | null; next: number; isReading: boolean };

const isAsking = ({ status }: Terminal): boolean => status?.state === "blocked" && status.blockedKind === "question";

const changeOf = ({ statusChangedAtMilliseconds }: Terminal): number => statusChangedAtMilliseconds ?? 0;

const none = { open: null, last: null } as const;

const waitingFirst = ({ hook, sent }: Request): number => {
  if (hook.reply) return 0;
  return sent ? 1 : 2;
};

const isAnswerSentTo = ({ sent }: Request, parts: readonly AnsweredPart[]): boolean => sent !== null && areSameAnswers(partsOf(sent.answers), parts);

function endHook({ hook }: Request, reply: HookReply): void {
  const { reply: send } = hook;
  hook.reply = null;
  send?.(reply);
}

// With several questions of one turn, only one is in the terminal, and hc doesn't always say which. An answer reaches its own question in any order.
function inTerminal(requests: readonly Request[], terminal: Terminal): Request | null {
  const rankOf = (request: Request): number => {
    const about = request.reader.compareQuestion(terminal.status?.message ?? null, request.parts);
    if (about === "different") return Infinity;
    return (about === "same" ? 0 : 3) + waitingFirst(request);
  };
  const ranked = requests.map((request) => ({ request, rank: rankOf(request) })).filter(({ rank }) => rank !== Infinity);
  return ranked.toSorted((one, other) => one.rank - other.rank)[0]?.request ?? null;
}

function openIn(requests: readonly Request[], terminal: Terminal | null): Request | null {
  if (!terminal) return null;
  return isAsking(terminal) ? inTerminal(requests, terminal) : (requests.find(({ sent }) => sent !== null) ?? null);
}

function answerOf({ sent, hook }: Request): OpenQuestion["answer"] {
  if (sent) return { kind: "sent", atMilliseconds: sent.atMilliseconds };
  return { kind: hook.reply ? "here" : "waitEnded" };
}

export function createQuestions({ isOn, readers, programs, sessions, store, listed, newRequest, now, after, onChange, onError }: QuestionsOptions): Questions {
  const bots = new Map<number, BotQuestions>();
  const looking = new Map<number, Looking>();

  function terminalOf(bot: number): Terminal | null {
    const known = sessions.bot(bot)?.session?.terminal;
    return (known && listed().find((candidate) => isSameTerminal(candidate, known))) ?? null;
  }

  function change(bot: number, changes: Partial<BotQuestions>): void {
    const questions = bots.get(bot);
    if (questions) bots.set(bot, { ...questions, ...changes });
  }

  function openOf(bot: number): Request | null {
    const questions = bots.get(bot);
    return questions && sessions.bot(bot)?.session?.id === questions.session ? openIn(questions.requests, terminalOf(bot)) : null;
  }

  function close(bot: number, request: Request, how: ClosedQuestion["how"], answers: readonly AnsweredPart[]): void {
    const requests = bots.get(bot)?.requests ?? [];
    change(bot, { requests: requests.filter(({ id }) => id !== request.id), last: { request: request.id, closedAtMilliseconds: now(), how, answers } });
    endHook(request, null);
    onChange();
  }

  // The same question can come again after the user refused it, and the conversation doesn't say that it was refused.
  function closeAnswered(bot: number, entry: Entry): void {
    if (entry.kind !== "answered") return;
    const { parts, atMilliseconds } = entry;
    const asked = bots.get(bot)?.requests.filter((one) => atMilliseconds >= one.askedAtMilliseconds && areSameQuestions(one.parts, parts)) ?? [];
    const request = asked.find((one) => isAnswerSentTo(one, parts)) ?? asked.toSorted((one, other) => Number(waitingFirst(one) === 2) - Number(waitingFirst(other) === 2))[0];
    if (!request) return;
    if (parts.every(({ answer }) => answer === null)) return close(bot, request, "notKnown", []);
    close(bot, request, isAnswerSentTo(request, parts) ? "answeredHere" : "answeredInTerminal", parts);
  }

  async function readAnswers(bot: number): Promise<void> {
    const questions = bots.get(bot);
    const saved = sessions.bot(bot);
    const conversation = sessions.lastConversation(bot);
    const conversations = saved && programs.get(saved.agent)?.conversations;
    if (!questions?.requests.length || !conversations || conversation === null) return;
    const position = questions.read?.conversation === conversation ? questions.read.position : null;
    const page = await conversations.readPage(saved.folder, conversation, position, position === null ? "back" : "on");
    if (bots.get(bot)?.session !== questions.session) return;
    change(bot, { read: { conversation, position: page.newer } });
    page.entries.forEach((entry) => closeAnswered(bot, entry));
    if (page.hasNewer && position !== null) await readAnswers(bot);
  }

  function endLooks(bot: number): void {
    const terminal = terminalOf(bot);
    // Another question or a permission of the same turn can be in front of this one.
    if (terminal && terminal.status?.state !== "blocked") bots.get(bot)?.requests.forEach((request) => close(bot, request, "notKnown", []));
  }

  async function look(bot: number, state: Looking): Promise<void> {
    if (state.isReading) return;
    state.isReading = true;
    await readAnswers(bot).catch(onError);
    state.isReading = false;
    if (!bots.get(bot)?.requests.length || looking.get(bot) !== state) return;
    const wait = looks[state.next];
    state.next += 1;
    const looksAgain = (milliseconds: number) => void (state.cancel = after(milliseconds, () => void look(bot, state)));
    if (wait !== undefined) return looksAgain(wait);
    try {
      endLooks(bot);
    } catch (error) {
      onError(error);
      looksAgain(looksAgainAfter);
    }
  }

  function lookFromNow(bot: number): void {
    const state = looking.get(bot) ?? { cancel: null, next: 0, isReading: false };
    looking.set(bot, state);
    state.cancel?.();
    state.next = 0;
    void look(bot, state);
  }

  function drop(bot: number): void {
    looking.get(bot)?.cancel?.();
    looking.delete(bot);
    const requests = bots.get(bot)?.requests ?? [];
    bots.delete(bot);
    requests.forEach((request) => endHook(request, null));
  }

  function follow(bot: number, { session, requests, changedAtMilliseconds }: BotQuestions): void {
    if (sessions.bot(bot)?.session?.id !== session) return drop(bot);
    const terminal = terminalOf(bot);
    if (!requests.length || !terminal || changeOf(terminal) === changedAtMilliseconds) return;
    change(bot, { changedAtMilliseconds: changeOf(terminal) });
    lookFromNow(bot);
  }

  return {
    arrive: ({ caller: { bot, session, isDirect }, reader, parts, input, hook }) => {
      if (bots.has(bot) && bots.get(bot)?.session !== session) drop(bot);
      const questions = bots.get(bot) ?? { session, requests: [], last: null, read: null, changedAtMilliseconds: null };
      if (!isOn || !parts || !isDirect || Buffer.byteLength(input) > longestInput || questions.requests.length >= mostOfBot) {
        hook.reply?.(null);
        hook.reply = null;
        return;
      }
      const request: Request = { id: newRequest(), input, parts, reader, askedAtMilliseconds: now(), hook, sent: null };
      bots.set(bot, { ...questions, requests: [...questions.requests, request] });
      onChange();
      lookFromNow(bot);
    },
    // A wait that ended says nothing about the question. It can still be in the terminal.
    hungUp: (hook) => [...bots].filter(([, { requests }]) => requests.some((request) => request.hook === hook)).forEach(([bot]) => lookFromNow(bot)),
    viewOf: (bot, session, agent, terminal) => {
      const reader = readers.get(agent);
      if (!reader) return { place: "agentCannot", ...none };
      if (!isOn) return { place: "off", ...none };
      const place = reader.questionPlaceOf(terminal && terminal.command);
      const questions = bots.get(bot);
      if (!questions || questions.session !== session) return { place, ...none };
      const open = openIn(questions.requests, terminal);
      const last = questions.last && { request: questions.last.request, closedAtMilliseconds: questions.last.closedAtMilliseconds, how: questions.last.how };
      return { place, open: open && { request: open.id, askedAtMilliseconds: open.askedAtMilliseconds, parts: open.parts.length, answer: answerOf(open) }, last };
    },
    textOf: (bot, id) => {
      const open = openOf(bot);
      return open?.id === id ? { request: id, input: open.input, parts: open.parts } : null;
    },
    answer: (bot, id, input, given) => {
      const questions = bots.get(bot);
      if (questions?.last?.request === id && questions.last.answers.length) return { kind: "alreadyAnswered", from: questions.last.how === "answeredHere" ? "page" : "terminal", answers: questions.last.answers };
      const known = questions?.requests.find((request) => request.id === id);
      if (known?.sent) return { kind: "alreadyAnswered", from: "sent", answers: partsOf(known.sent.answers) };
      const open = openOf(bot);
      if (!questions || open?.id !== id || !open.hook.reply) return { kind: "closed" };
      if (open.input !== input) return { kind: "anotherInput" };
      const answers = answersTo(open.parts, given);
      if (!answers) return { kind: "notAnAnswer" };
      const atMilliseconds = now();
      store.save({ request: id, bot, parts: partsOf(answers), sentAtMilliseconds: atMilliseconds });
      change(bot, { requests: questions.requests.map((request) => (request.id === id ? { ...request, sent: { answers, atMilliseconds } } : request)) });
      endHook(open, { answers });
      onChange();
      lookFromNow(bot);
      return { kind: "sent" };
    },
    terminalsChanged: () =>
      [...bots].forEach(([bot, questions]) => {
        try {
          follow(bot, questions);
        } catch (error) {
          onError(error);
        }
      }),
  };
}
