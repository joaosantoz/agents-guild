import type { Asked, AskedCommand, Decision, HookReply, PermissionReader } from "../ports/permissions.ts";
import type { SessionStore } from "../ports/sessions.ts";
import { formatAddress } from "../ports/address.ts";
import type { Session, Terminal, Terminals } from "../ports/terminals.ts";
import type { Caller } from "./callers.ts";
import type { Hook, Questions } from "./questions.ts";
import { isSameTerminal } from "./rules.ts";

// After the question leaves the terminal, a "no" there ends the hook at once, and a "yes" doesn't.
const hookEndsWithin = 500;
const endedJustNow = 1000;
const readsAgainAfter = 1000;
const longestInput = 64 * 1024;

export type TerminalOnly = Extract<Asked, { kind: "other" }>["reason"] | "tooLong" | "notProved" | "anotherRequest" | "waitEnded";

export type OpenRequest = {
  readonly request: string;
  readonly askedAtMilliseconds: number;
  readonly asks: "command" | "other";
  readonly tool: string | null;
  readonly answer: { readonly kind: "here" } | { readonly kind: "terminal"; readonly reason: TerminalOnly } | { readonly kind: "sent"; readonly decision: Decision; readonly atMilliseconds: number };
};

export type ClosedRequest = {
  readonly request: string;
  readonly closedAtMilliseconds: number;
  readonly how: "allowed" | "denied" | "answeredInTerminal" | "deniedOrStoppedInTerminal" | "notKnown";
};

export type PermissionsView = {
  readonly place: ReturnType<PermissionReader["placeOf"]> | "off";
  readonly open: OpenRequest | null;
  readonly last: ClosedRequest | null;
};

export type PermissionText = Omit<AskedCommand, "kind"> & { readonly request: string; readonly input: string };

export type Answered = { readonly kind: "sent" | "closed" | "anotherInput" } | { readonly kind: "alreadyAnswered"; readonly decision: Decision };

export type Permissions = {
  // Gives the function to call when the hook ends before its answer.
  readonly ask: (caller: Promise<Caller | null>, input: string | null, reply: (answer: HookReply) => void) => () => void;
  readonly viewOf: (bot: number, session: number | null, agent: string, terminal: Terminal | null) => PermissionsView;
  readonly textOf: (bot: number, request: string) => PermissionText | null;
  readonly answer: (bot: number, request: string, input: string, decision: Decision) => Answered;
  readonly terminalsChanged: () => void;
};

export type PermissionsOptions = {
  readonly readers: ReadonlyMap<string, PermissionReader>;
  // Without it, only a question goes on from here.
  readonly isOn: boolean;
  readonly questions: Pick<Questions, "arrive" | "hungUp">;
  readonly sessions: Pick<SessionStore, "bot">;
  readonly terminals: Pick<Terminals, "read">;
  readonly listed: () => readonly Terminal[];
  readonly newRequest: () => string;
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onChange: () => void;
  readonly onError: (error: unknown) => void;
};

type Request = {
  readonly id: string;
  readonly session: number;
  readonly input: string | null;
  readonly asked: Asked | null;
  readonly isTooLong: boolean;
  readonly reader: PermissionReader;
  readonly isDirect: boolean;
  // The question of an earlier request can still be in the terminal, or on its way there.
  readonly isContested: boolean;
  readonly askedAtMilliseconds: number;
  readonly hook: Hook;
  // The question of the terminal in which this request was seen.
  readonly seen: { readonly changedAtMilliseconds: number; readonly about: ReturnType<PermissionReader["compare"]> } | null;
  readonly sent: { readonly decision: Decision; readonly atMilliseconds: number } | null;
};

type BotRequests = { readonly session: number; readonly open: Request | null; readonly last: ClosedRequest | null; readonly answered: { readonly request: string; readonly decision: Decision } | null; readonly passedMilliseconds: number };

// "expected" is a request whose question hc hasn't shown. "gone" says that hc was seen after the last question.
type Question = { readonly kind: "expected" | "gone" } | { readonly kind: "shown"; readonly changedAtMilliseconds: number };

const isAsking = ({ status }: Terminal): boolean => status?.state === "blocked" && status.blockedKind === "permission";

const keyOf = ({ address, createdAtMilliseconds }: Session): string => `${formatAddress(address)} ${createdAtMilliseconds}`;

// After a start of the server, a question from before can still be open.
const beforeStart: Question = { kind: "shown", changedAtMilliseconds: -1 };

const changeOf = ({ statusChangedAtMilliseconds }: Terminal): number => statusChangedAtMilliseconds ?? 0;

function endHook({ hook }: Request, decision: Decision | null): void {
  const { reply } = hook;
  hook.reply = null;
  reply?.(decision);
}

function terminalOnly({ asked, isTooLong, isDirect, isContested, seen, hook }: Request): TerminalOnly | null {
  if (asked?.kind === "other") return asked.reason;
  if (asked === null || isTooLong) return "tooLong";
  if (!isDirect) return "notProved";
  if (seen?.about === "different" || (seen?.about === "notSaid" && isContested)) return "anotherRequest";
  return hook.reply ? null : "waitEnded";
}

function answerOf(request: Request): OpenRequest["answer"] {
  if (request.sent) return { kind: "sent", ...request.sent };
  const reason = terminalOnly(request);
  return reason ? { kind: "terminal", reason } : { kind: "here" };
}

const asksCommand = ({ asked }: Request): boolean => asked?.kind === "command" || (asked?.kind === "other" && asked.reason === "unknownField");

export function createPermissions({ readers, isOn, questions: ofQuestions, sessions, terminals, listed, newRequest, now, after, onChange, onError }: PermissionsOptions): Permissions {
  const bots = new Map<number, BotRequests>();
  const questions = new Map<string, Question>();
  const readings = new Map<string, "once" | "again">();
  let arrivals: Promise<void> = Promise.resolve();

  function followQuestion(terminal: Terminal): void {
    const key = keyOf(terminal.session);
    const question = questions.get(key) ?? beforeStart;
    const changedAtMilliseconds = changeOf(terminal);
    if (isAsking(terminal)) return void (question.kind === "expected" && questions.set(key, { kind: "shown", changedAtMilliseconds }));
    if (question.kind === "shown" && changedAtMilliseconds > question.changedAtMilliseconds) questions.set(key, { kind: "gone" });
  }

  function requestsOf(bot: number, session: number): BotRequests {
    const requests = bots.get(bot);
    return requests?.session === session ? requests : { session, open: null, last: null, answered: null, passedMilliseconds: -1 };
  }

  function change(bot: number, id: string, changes: Partial<Request>): void {
    const requests = bots.get(bot);
    if (requests?.open?.id === id) bots.set(bot, { ...requests, open: { ...requests.open, ...changes } });
  }

  function close(bot: number, how: ClosedRequest["how"]): void {
    const requests = bots.get(bot);
    if (!requests?.open) return;
    const { open } = requests;
    const last = open.seen ? { request: open.id, closedAtMilliseconds: now(), how } : requests.last;
    bots.set(bot, { ...requests, open: null, last, passedMilliseconds: Math.max(requests.passedMilliseconds, open.seen?.changedAtMilliseconds ?? 0) });
    onChange();
  }

  function correct(bot: number, id: string, how: ClosedRequest["how"]): void {
    const requests = bots.get(bot);
    if (requests?.last?.request !== id) return;
    bots.set(bot, { ...requests, last: { ...requests.last, how } });
    onChange();
  }

  // The terminal left the question of this request.
  function left(bot: number, request: Request): void {
    const { id, sent, hook } = request;
    if (sent) return close(bot, sent.decision === "allow" ? "allowed" : "denied");
    if (hook.reply === null) return close(bot, hook.endedAtMilliseconds !== null && now() - hook.endedAtMilliseconds < endedJustNow ? "deniedOrStoppedInTerminal" : "notKnown");
    close(bot, "notKnown");
    after(hookEndsWithin, () => {
      correct(bot, id, hook.reply ? "answeredInTerminal" : "deniedOrStoppedInTerminal");
      endHook(request, null);
    });
  }

  function see(bot: number, terminal: Terminal): void {
    const requests = bots.get(bot);
    const request = requests?.open;
    if (!request || request.seen || !isAsking(terminal) || changeOf(terminal) <= requests.passedMilliseconds) return;
    const about = request.asked?.kind === "command" ? request.reader.compare(terminal.status?.message ?? null, request.asked.command) : "notSaid";
    questions.set(keyOf(terminal.session), { kind: "shown", changedAtMilliseconds: changeOf(terminal) });
    change(bot, request.id, { seen: { changedAtMilliseconds: changeOf(terminal), about } });
    const seen = bots.get(bot)?.open;
    if (seen && terminalOnly(seen)) endHook(seen, null);
    onChange();
  }

  // Only a reading that began after the request arrived can show it, because the list can still have the question of another one.
  async function read(bot: number, id: string): Promise<void> {
    const session = sessions.bot(bot)?.session;
    const terminal = session?.terminal && (await terminals.read(session.terminal.address));
    const isWanted = bots.get(bot)?.open?.id === id && bots.get(bot)?.session === session?.id;
    if (session?.terminal && isWanted && terminal && isSameTerminal(terminal, session.terminal)) see(bot, terminal);
  }

  function look(bot: number, id: string): void {
    if (readings.has(id)) return void readings.set(id, "again");
    readings.set(id, "once");
    const finish = (looksAgain: boolean) => {
      readings.delete(id);
      const open = bots.get(bot)?.open;
      if (looksAgain && open?.id === id && !open.seen) look(bot, id);
    };
    read(bot, id).then(
      () => finish(readings.get(id) === "again"),
      (error: unknown) => {
        onError(error);
        after(readsAgainAfter, () => finish(true));
      },
    );
  }

  function follow(bot: number, request: Request): void {
    const session = sessions.bot(bot)?.session;
    if (session?.id !== request.session) {
      endHook(request, null);
      return close(bot, "notKnown");
    }
    const terminal = listed().find((candidate) => session.terminal !== null && isSameTerminal(candidate, session.terminal));
    if (!terminal) return;
    if (!request.seen) return isAsking(terminal) ? look(bot, request.id) : undefined;
    if (changeOf(terminal) > request.seen.changedAtMilliseconds) left(bot, request);
  }

  function replace(requests: BotRequests): BotRequests {
    const { open } = requests;
    if (!open) return requests;
    endHook(open, null);
    const last = open.seen ? { request: open.id, closedAtMilliseconds: now(), how: "notKnown" as const } : requests.last;
    // The answered question of the older request can still be in the terminal, and it isn't of the new one.
    const passedMilliseconds = open.sent && open.seen ? Math.max(requests.passedMilliseconds, open.seen.changedAtMilliseconds) : requests.passedMilliseconds;
    return { ...requests, open: null, last, passedMilliseconds };
  }

  async function arrive(calling: Promise<Caller | null>, input: string | null, hook: Hook, askedAtMilliseconds: number): Promise<void> {
    const caller = await calling;
    const reader = caller && readers.get(sessions.bot(caller.bot)?.agent ?? "");
    if (!hook.reply) return;
    const asked = reader && input !== null ? reader.read(input) : null;
    if (caller && reader && input !== null && asked?.kind === "question") return void ofQuestions.arrive({ caller, reader, parts: asked.parts, input, hook });
    if (!caller || !reader || asked?.kind === "question" || !isOn) {
      hook.reply(null);
      hook.reply = null;
      return;
    }
    const old = bots.get(caller.bot);
    if (old?.open && old.session !== caller.session) endHook(old.open, null);
    const before = requestsOf(caller.bot, caller.session);
    const terminal = sessions.bot(caller.bot)?.session?.terminal;
    const key = terminal ? keyOf(terminal) : "";
    const isContested = questions.get(key)?.kind !== "gone" && !before.open?.sent;
    questions.set(key, { kind: "expected" });
    const request: Request = { id: newRequest(), session: caller.session, input, asked, isTooLong: input === null || Buffer.byteLength(input) > longestInput, reader, isDirect: caller.isDirect, isContested, askedAtMilliseconds, hook, seen: null, sent: null };
    bots.set(caller.bot, { ...replace(before), open: request });
    // The question of a subagent comes to the terminal only after its hook ends.
    if (terminalOnly(request)) endHook(request, null);
    onChange();
    look(caller.bot, request.id);
  }

  function hungUp(hook: Hook): void {
    if (!hook.reply) return;
    hook.reply = null;
    hook.endedAtMilliseconds = now();
    ofQuestions.hungUp(hook);
    const [bot, requests] = [...bots].find(([, { open }]) => open?.hook === hook) ?? [];
    if (bot !== undefined && requests && !requests.open?.seen) bots.set(bot, { ...requests, open: null });
    onChange();
  }

  return {
    ask: (caller, input, reply) => {
      const hook: Hook = { reply, endedAtMilliseconds: null };
      const askedAtMilliseconds = now();
      arrivals = arrivals.then(() => arrive(caller, input, hook, askedAtMilliseconds)).catch((error: unknown) => {
        onError(error);
        hook.reply?.(null);
        hook.reply = null;
        // The question of an unknown bot comes to its terminal.
        listed().forEach(({ session }) => questions.set(keyOf(session), { kind: "expected" }));
      });
      return () => hungUp(hook);
    },
    viewOf: (bot, session, agent, terminal) => {
      const reader = readers.get(agent);
      if (!reader || !isOn) return { place: "off", open: null, last: null };
      const { open, last } = session === null ? { open: null, last: null } : requestsOf(bot, session);
      const place = reader.placeOf(terminal && terminal.command);
      if (!open?.seen) return { place, open: null, last };
      const tool = open.asked?.kind === "other" ? open.asked.tool : null;
      return { place, open: { request: open.id, askedAtMilliseconds: open.askedAtMilliseconds, asks: asksCommand(open) ? "command" : "other", tool, answer: answerOf(open) }, last };
    },
    textOf: (bot, id) => {
      const open = bots.get(bot)?.open;
      if (open?.id !== id || !open.seen || open.input === null || open.asked?.kind !== "command" || answerOf(open).kind !== "here") return null;
      const { kind: _kind, ...asked } = open.asked;
      return { request: id, input: open.input, ...asked };
    },
    answer: (bot, id, input, decision) => {
      const requests = bots.get(bot);
      if (requests?.answered?.request === id) return { kind: "alreadyAnswered", decision: requests.answered.decision };
      const open = requests?.open;
      if (!requests || open?.id !== id || !open.seen || sessions.bot(bot)?.session?.id !== open.session) return { kind: "closed" };
      if (terminalOnly(open)) return { kind: "closed" };
      if (open.input !== input) return { kind: "anotherInput" };
      bots.set(bot, { ...requests, answered: { request: id, decision }, open: { ...open, sent: { decision, atMilliseconds: now() } } });
      endHook(open, decision);
      onChange();
      return { kind: "sent" };
    },
    terminalsChanged: () => {
      listed().forEach(followQuestion);
      [...bots].forEach(([bot, { open }]) => {
        try {
          if (open) follow(bot, open);
        } catch (error) {
          onError(error);
        }
      });
    },
  };
}
