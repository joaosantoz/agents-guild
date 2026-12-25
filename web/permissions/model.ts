import type { AnsweredPermission, OpenPermission, PermissionContent, PermissionDecision } from "../../contract/permission.ts";
import type { Sent } from "../team/requests.ts";

// "counted" is the answer that the server took, which can be of another page.
// "lost" is a click without an answer of the server. "mayAnswerAgain" is one after which the server said that the request still waits.
export type Attempt = { readonly request: string; readonly decision: PermissionDecision; readonly counted: PermissionDecision | null; readonly kind: "sending" | "sent" | "lost" | "mayAnswerAgain" | "alreadyAnswered" | "closed" | "refused"; readonly atMilliseconds: number };
export type Reading = { readonly request: string; readonly content: PermissionContent | null; readonly problem: string | null; readonly atMilliseconds: number; readonly isReadToEnd: boolean };
// What this page saw of the last request, so that it never says that nothing was sent without knowing it.
export type Watched = { readonly request: string; readonly wasSent: boolean };
type Box<Value> = { value: Value };

export type PermissionRequests = {
  readonly read: (request: string) => Promise<Sent<PermissionContent>>;
  readonly answer: (content: PermissionContent, decision: PermissionDecision) => Promise<Sent<AnsweredPermission>>;
};

type Options = {
  readonly requests: PermissionRequests;
  readonly now: () => number;
  // It returns what cancels the wait.
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly box: <Value>(value: Value) => Box<Value>;
};

export const answersAfter = 500;
export const longestAnswer = 10_000;
const asksAgainAfter = 2000;
const nothing = (): void => {};

const hasText = ({ asks, answer }: OpenPermission): boolean => asks === "command" && answer.kind === "here";

// The command is only here, in memory, and leaves with its request.
export function createPermissionModel({ requests, now, after, box }: Options) {
  const reading = box<Reading | null>(null);
  const attempt = box<Attempt | null>(null);
  const watched = box<Watched | null>(null);
  let open: OpenPermission | null = null;
  let isStopped = false;
  let isResting = false;
  let cancelWait = nothing;

  const isOpen = (request: string): boolean => !isStopped && open?.request === request;

  async function read(request: string): Promise<void> {
    reading.value = { request, content: null, problem: null, atMilliseconds: now(), isReadToEnd: false };
    const sent = await requests.read(request);
    if (!isOpen(request)) return;
    const content = sent.kind === "done" && sent.answer.request === request ? sent.answer : null;
    const problem = sent.kind === "refused" ? sent.refusal.message : null;
    reading.value = { request, content, problem, atMilliseconds: now(), isReadToEnd: false };
  }

  function follow(next: OpenPermission | null): void {
    const isAnother = next?.request !== open?.request;
    open = next;
    if (isAnother) {
      cancelWait();
      // The last answer stays to say how its request ended, with its command. A command that wasn't answered here leaves at once.
      if (next || attempt.value === null) reading.value = null;
    }
    if (next) watched.value = { request: next.request, wasSent: next.answer.kind === "sent" || (!isAnother && watched.value?.wasSent === true) };
    if (next && hasText(next) && reading.value?.request !== next.request) void read(next.request);
  }

  function wait(milliseconds: number, run: () => void): void {
    cancelWait();
    cancelWait = after(milliseconds, run);
  }

  const settle = (own: Attempt, kind: Attempt["kind"], counted: PermissionDecision | null = null): Attempt => (attempt.value = { ...own, kind, counted });

  // The server gives the text only while the request still waits for an answer, so this says if the click arrived.
  async function askAgain(lost: Attempt): Promise<void> {
    const sent = await requests.read(lost.request);
    if (attempt.value !== lost || !isOpen(lost.request) || isResting) return;
    if (sent.kind === "done" && sent.answer.input === reading.value?.content?.input) return void settle(lost, "mayAnswerAgain");
    wait(asksAgainAfter, () => void askAgain(lost));
  }

  function lose(own: Attempt): void {
    cancelWait();
    void askAgain(settle(own, "lost"));
  }

  const canAnswer = (request: string): boolean => {
    const { value: shown } = reading;
    const isFree = attempt.value?.request !== request || attempt.value.kind === "mayAnswerAgain";
    return isFree && isOpen(request) && open?.answer.kind === "here" && shown?.request === request && shown.content !== null && shown.isReadToEnd;
  };

  // Only a press of the user comes here, with the request that its button shows.
  async function answer(request: string, decision: PermissionDecision): Promise<void> {
    const content = reading.value?.content;
    if (!content || !canAnswer(request) || now() - (reading.value?.atMilliseconds ?? 0) < answersAfter) return;
    const own: Attempt = { request, decision, counted: null, kind: "sending", atMilliseconds: now() };
    attempt.value = own;
    wait(longestAnswer, () => lose(own));
    const sent = await requests.answer(content, decision);
    // An answer that comes after the wait still says what happened, unless the user pressed again.
    const current = attempt.value as Attempt | null;
    if (isStopped || current?.request !== request || current.atMilliseconds !== own.atMilliseconds) return;
    if (sent.kind === "refused" && sent.refusal.code === "no_answer") return current.kind === "sending" ? lose(own) : undefined;
    cancelWait();
    if (sent.kind === "refused") return void settle(own, "refused");
    settle(own, sent.answer.kind, sent.answer.kind === "alreadyAnswered" ? sent.answer.decision : null);
  }

  return {
    reading,
    attempt,
    watched,
    follow,
    canAnswer,
    answer,
    readToEnd: (request: string): void => {
      const { value } = reading;
      if (value?.request === request && value.content && !value.isReadToEnd) reading.value = { ...value, isReadToEnd: true };
    },
    readAgain: (): void => {
      if (open && hasText(open) && reading.value?.problem) void read(open.request);
    },
    // The line of the last request left the screen, and its command goes with it.
    forget: (): void => {
      if (open) return;
      reading.value = null;
      attempt.value = null;
    },
    // A conversation out of the page hears nothing about its request, so it asks nothing until it comes back.
    rest: (): void => {
      isResting = true;
      if (attempt.value?.kind === "lost") cancelWait();
    },
    wake: (): void => {
      if (!isResting) return;
      isResting = false;
      if (attempt.value?.kind === "lost") void askAgain(attempt.value);
    },
    stop: (): void => {
      isStopped = true;
      cancelWait();
      reading.value = null;
    },
  };
}

export type PermissionModel = ReturnType<typeof createPermissionModel>;
