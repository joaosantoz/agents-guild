import type { AnsweredQuestion, BotQuestions, ClosedQuestion, OpenQuestion, PartAnswer, QuestionContent, QuestionPart } from "../../contract/question.ts";
import type { Sent } from "../team/requests.ts";
import type { QuestionText } from "../kept-texts.ts";
import { answersOf, type Choice, emptyChoice, isAnswered, textsOf } from "./choices.ts";

export type Given = Extract<AnsweredQuestion, { readonly kind: "alreadyAnswered" }>;
// "lost" is a click without an answer of the server, which nobody can repeat. After "refused" nothing was sent, and the user can press again.
export type Attempt = { readonly kind: "sending" | "sent" | "lost" | "closed"; readonly atMilliseconds: number } | { readonly kind: "refused"; readonly message: string; readonly atMilliseconds: number } | { readonly kind: "alreadyAnswered"; readonly given: Given; readonly atMilliseconds: number };
export type Reading = { readonly request: string; readonly content: QuestionContent | null; readonly problem: string | null };
export type Draft = { readonly at: number; readonly choices: readonly Choice[] };
// The last question that left, with what the user chose in it, and the texts of the ones before it that were never sent.
export type Ended = { readonly request: string; readonly parts: readonly QuestionPart[]; readonly choices: readonly Choice[]; readonly attempt: Attempt | null; readonly askedAtMilliseconds: number; readonly atMilliseconds: number; readonly earlier: readonly Unsent[] };
type Unsent = { readonly request: string; readonly text: string };
type Before = Unsent & { readonly wasTried: boolean };
type Left = { readonly draft: Draft; readonly attempt: Attempt | null };
type Cell<Value> = { value: Value };

export type QuestionRequests = {
  readonly read: (request: string) => Promise<Sent<QuestionContent>>;
  readonly answer: (content: QuestionContent, answers: readonly PartAnswer[]) => Promise<Sent<AnsweredQuestion>>;
};

type Options = {
  readonly requests: QuestionRequests;
  readonly now: () => number;
  // It returns what cancels the wait.
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly cell: <Value>(value: Value) => Cell<Value>;
  readonly texts?: QuestionTexts;
};

// Where the page keeps an answer that wasn't sent, so it is there after the server restarts.
export type QuestionTexts = { readonly requests: () => readonly string[]; readonly read: (request: string) => QuestionText | null; readonly keep: (request: string, text: QuestionText | null) => void };
const noTexts: QuestionTexts = { requests: () => [], read: () => null, keep: () => {} };

export const longestAnswer = 10_000;
const mostLeft = 10;
const noDraft: Draft = { at: 0, choices: [] };

// The choices are the same in each place that shows the question.
export function createQuestionModel({ requests, now, after, cell, texts = noTexts }: Options) {
  const reading = cell<Reading | null>(null);
  const draft = cell<Draft>(noDraft);
  const attempt = cell<Attempt | null>(null);
  const ended = cell<Ended | null>(null);
  const wasChanged = cell(false);
  // When the user wrote the answer that came back from the browser, and the texts of the questions that are not open anymore.
  const cameBackAt = cell<number | null>(null);
  const fromBefore = cell<readonly Before[]>(texts.requests().flatMap((request) => {
    const kept = texts.read(request);
    const text = textsOf(kept?.choices ?? []);
    return text ? [{ request, text, wasTried: kept?.wasTried ?? false }] : [];
  }));
  let open: OpenQuestion | null = null;
  let last: ClosedQuestion | null = null;
  let isStopped = false;
  // A question can leave the front of the terminal and come back, with what was chosen and sent.
  const left = new Map<string, Left>();

  const contentOf = (request: string | undefined): QuestionContent | null => (reading.value?.request === request ? (reading.value?.content ?? null) : null);

  async function read(request: string): Promise<void> {
    const own: Reading = { request, content: null, problem: null };
    reading.value = own;
    const sent = await requests.read(request);
    if (reading.value !== own) return;
    if (sent.kind === "refused") return void (reading.value = { ...own, problem: sent.refusal.message });
    const before = left.get(request);
    left.delete(request);
    const kept = before ? null : texts.read(request);
    // The options of another version of the question can mean something else, and only the texts are shown again.
    const isSame = kept !== null && kept.parts === JSON.stringify(sent.answer.parts) && kept.choices.length === sent.answer.parts.length;
    draft.value = before?.draft ?? (isSame ? { at: Math.min(Math.max(kept.at, 0), sent.answer.parts.length), choices: kept.choices } : { at: 0, choices: sent.answer.parts.map(() => emptyChoice) });
    cameBackAt.value = isSame ? kept.writtenAt : null;
    if (isSame) fromBefore.value = fromBefore.value.filter((one) => one.request !== request);
    if (before) attempt.value = before.attempt;
    if (ended.value) ended.value = ended.value.request === request ? null : { ...ended.value, earlier: ended.value.earlier.filter((one) => one.request !== request) };
    reading.value = { ...own, content: sent.answer };
  }

  function unsent(): readonly Unsent[] {
    const { value: before } = ended;
    if (!before) return [];
    const wasSent = before.attempt?.kind === "sent" && last?.request === before.request && last.how === "answeredHere";
    const text = wasSent ? "" : textsOf(before.choices);
    return text ? [...before.earlier, { request: before.request, text }] : before.earlier;
  }

  function end(): void {
    const content = contentOf(open?.request);
    if (open && content) {
      left.set(open.request, { draft: draft.value, attempt: attempt.value });
      [...left.keys()].slice(0, -mostLeft).forEach((request) => left.delete(request));
      ended.value = { request: open.request, parts: content.parts, choices: draft.value.choices, attempt: attempt.value, askedAtMilliseconds: open.askedAtMilliseconds, atMilliseconds: now(), earlier: unsent() };
    }
    reading.value = null;
    draft.value = noDraft;
    attempt.value = null;
    wasChanged.value = false;
    cameBackAt.value = null;
  }

  function forgetTexts(asked: readonly string[]): void {
    asked.forEach((request) => texts.keep(request, null));
  }

  function keepText(request: string, parts: readonly QuestionPart[], wasTried = false): void {
    const { at, choices } = draft.value;
    texts.keep(request, choices.some(isAnswered) ? { at, parts: JSON.stringify(parts), choices, writtenAt: now(), wasTried } : null);
  }

  const isFree = (): boolean => attempt.value === null || attempt.value.kind === "refused";
  const canChange = (request: string): boolean => open?.request === request && open.answer.kind === "here" && contentOf(request) !== null && isFree();

  function change(request: string, part: number, next: (choice: Choice, asked: QuestionPart) => Choice): void {
    const asked = contentOf(request)?.parts[part];
    if (!asked || !canChange(request)) return;
    draft.value = { ...draft.value, choices: draft.value.choices.map((choice, index) => (index === part ? next(choice, asked) : choice)) };
    if (cameBackAt.value !== null) cameBackAt.value = now();
    keepText(request, contentOf(request)?.parts ?? []);
  }

  // The answer can come after the wait, or after the question left. It still says what happened.
  function settle(request: string, own: Attempt, next: Attempt): void {
    if (next.kind === "sent") forgetTexts([request]);
    if (["refused", "alreadyAnswered", "closed"].includes(next.kind) && open?.request === request) keepText(request, contentOf(request)?.parts ?? []);
    const before = left.get(request);
    if (before?.attempt?.atMilliseconds === own.atMilliseconds) left.set(request, { ...before, attempt: next });
    if (open?.request === request && attempt.value?.atMilliseconds === own.atMilliseconds) attempt.value = next;
    else if (ended.value?.request === request && ended.value.attempt?.atMilliseconds === own.atMilliseconds) ended.value = { ...ended.value, attempt: next };
  }

  // Only a press of the user comes here, with the request that its button shows.
  async function send(request: string): Promise<void> {
    const content = contentOf(request);
    const answers = content && answersOf(content.parts, draft.value.choices);
    if (!content || !answers || !canChange(request)) return;
    const own: Attempt = { kind: "sending", atMilliseconds: now() };
    attempt.value = own;
    keepText(request, content.parts, true);
    const cancelWait = after(longestAnswer, () => settle(request, own, { ...own, kind: "lost" }));
    const sent = await requests.answer(content, answers);
    cancelWait();
    if (isStopped) return;
    if (sent.kind === "done") return settle(request, own, sent.answer.kind === "alreadyAnswered" ? { kind: "alreadyAnswered", given: sent.answer, atMilliseconds: own.atMilliseconds } : { ...own, kind: sent.answer.kind });
    if (sent.refusal.code === "no_answer") return settle(request, own, { ...own, kind: "lost" });
    if (sent.refusal.code !== "question_changed" || open?.request !== request) return settle(request, own, { kind: "refused", message: sent.refusal.message, atMilliseconds: own.atMilliseconds });
    attempt.value = null;
    left.delete(request);
    await read(request);
    wasChanged.value = open?.request === request;
  }

  return {
    reading,
    draft,
    attempt,
    ended,
    wasChanged,
    cameBackAt,
    fromBefore,
    canChange,
    send,
    follow: ({ open: next, last: closed }: Pick<BotQuestions, "open" | "last">): void => {
      const isAnother = next?.request !== open?.request;
      if (isAnother) end();
      open = next;
      last = closed;
      if (next && isAnother) void read(next.request);
    },
    readAgain: (): void => {
      if (open && reading.value?.problem) void read(open.request);
    },
    change,
    goTo: (request: string, at: number): void => {
      const content = contentOf(request);
      if (!content || at < 0 || at > content.parts.length) return;
      if (at === content.parts.length && !draft.value.choices.every(isAnswered)) return;
      draft.value = { ...draft.value, at };
    },
    // After the last part, the one that still has no answer comes before the end.
    goOn: (request: string): void => {
      const content = contentOf(request);
      if (!content) return;
      const { at, choices } = draft.value;
      const missing = choices.findIndex((choice) => !isAnswered(choice));
      const next = at + 1 < content.parts.length || missing === -1 ? at + 1 : missing;
      draft.value = { choices, at: Math.min(next, content.parts.length) };
    },
    forget: (): void => {
      if (ended.value) forgetTexts([ended.value.request, ...ended.value.earlier.map(({ request }) => request)]);
      ended.value = null;
    },
    discardBefore: (request: string): void => {
      forgetTexts([request]);
      fromBefore.value = fromBefore.value.filter((one) => one.request !== request);
    },
    stop: (): void => {
      isStopped = true;
      open = null;
      reading.value = null;
    },
  };
}

export type QuestionModel = ReturnType<typeof createQuestionModel>;
