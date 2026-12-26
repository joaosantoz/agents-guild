import type { LastWords, WrittenAfter } from "../ports/works.ts";
import type { EndedBadly, InboxStore, PendingCheck, RunQuestion, SavedTroubles, UserCall } from "../ports/inbox.ts";
import { reasonTexts } from "../ports/deliveries.ts";
import type { EndedWait, WaitingCard, WaitStore } from "../ports/card-waits.ts";
import type { LiveAgent } from "../agents/view.ts";
import { type Crashes, firstWordsOf, type Stays } from "./crashes.ts";
import type { LiveBot } from "./live.ts";
import type { WaitReason } from "./queue.ts";
import { stateOfWaited } from "./card-waits.ts";
import { reasonOfEndedWait } from "./run-work.ts";
import type { BotQueue, HeldBox, LimitOfAgent } from "./team-queue.ts";
import type { Silence } from "../ports/silences.ts";
import { cutAroundCall } from "./user-calls.ts";
import { endedText, waitText } from "./wait-text.ts";

export const longestShown = 300;

type Common = { readonly bot: number; readonly sinceMilliseconds: number };
type Ended = Pick<EndedBadly, "delivery" | "room" | "thread" | "message" | "reason" | "text" | "ofCard">;

type CardName = Pick<WaitingCard, "number" | "title">;
type WaitLine = Common & { readonly card: CardName } & ({ readonly kind: "waitedCardRemoved" | "confirmDone"; readonly cards: readonly number[] } | { readonly kind: "waitEnded"; readonly reason: ReturnType<typeof reasonOfEndedWait>; readonly owner: EndedWait["owner"] });

export type InboxLine =
  | (Common & { readonly kind: "asks"; readonly call: number; readonly calls: number; readonly place: UserCall["place"]; readonly paragraph: string })
  | (Common & { readonly kind: "needsUser"; readonly number: number; readonly run: number; readonly question: number; readonly text: string | null; readonly written?: WrittenAfter; readonly lastWords?: LastWords })
  | PendingCheck
  | WaitLine
  | (Common & { readonly kind: "question"; readonly address: string; readonly isKnown: boolean; readonly limit?: { readonly untilMilliseconds: number | null; readonly hasEnded: boolean } })
  | (Common & { readonly kind: "off"; } & Pick<SavedTroubles["off"][number], "reason" | "waiting">)
  | (Common & { readonly kind: "oldTerminal"; readonly address: string; readonly createdAtMilliseconds: number })
  | (Common & { readonly kind: "stopped"; readonly inDoubt: readonly number[]; readonly interrupted: readonly Ended[]; readonly box: HeldBox | null; readonly waiting: number })
  | (Common & { readonly kind: "failed"; readonly failures: readonly Ended[]; readonly lastFailureAtMilliseconds: number | null })
  | (Common & { readonly kind: "pair"; readonly other: number })
  | (Common & { readonly kind: "waits"; readonly messages: number; readonly why: string })
  | (Common & { readonly kind: "silent"; readonly doing: Silence["doing"] })
  | (Common & { readonly kind: "limit"; readonly agent: string; readonly bots: readonly number[]; readonly nextTryAtMilliseconds: number | null });

export type InboxView = {
  readonly lines: readonly InboxLine[];
  readonly areQuestionsKnown: boolean;
  readonly botsWithNameOfUser: readonly number[];
  readonly crashes?: readonly { readonly crash: number; readonly sinceMilliseconds: number; readonly turns: readonly { readonly bot: number; readonly delivery: number; readonly card: number | null; readonly title: string | null; readonly message: { readonly author: "user" | "bot" | "app"; readonly bot: string | null; readonly firstWords: string } | null; readonly stays: Stays | null }[] }[];
};

export type Question = { readonly bot: number; readonly address: string; readonly sinceMilliseconds: number };
export type TeamSeen = { readonly bots: readonly LiveBot[]; readonly queue: { readonly bots: readonly BotQueue[]; readonly limits?: readonly LimitOfAgent[] } };
type Given = { readonly team: TeamSeen; readonly calls: readonly UserCall[]; readonly runQuestions: readonly RunQuestion[]; readonly pendingChecks: readonly PendingCheck[]; readonly waiting: readonly WaitingCard[]; readonly endedWaits: readonly EndedWait[]; readonly troubles: SavedTroubles; readonly silences?: readonly Silence[]; readonly questions: readonly Question[]; readonly areQuestionsKnown: boolean; readonly shown: (call: UserCall) => string; readonly hasEnded?: ((bot: number) => boolean) | undefined; readonly willClose?: ((bot: number) => boolean) | undefined };
type Line<Kind extends InboxLine["kind"]> = Extract<InboxLine, { readonly kind: Kind }>;

const earliest = (times: readonly number[]): number => Math.min(...times);
const endedOf = ({ delivery, room, thread, message, reason, text, ofCard }: EndedBadly): Ended => ({ delivery, room, ...(thread === undefined ? {} : { thread }), message, reason, text, ...(ofCard && { ofCard }) });

function placeKey({ bot, project, place }: UserCall): string {
  if (place.kind === "chat") return `chat ${bot}`;
  return place.kind === "room" ? `room ${place.room} ${place.thread ?? ""} ${bot}` : `card ${project} ${place.number} ${bot}`;
}

function linesOfCalls({ calls, shown }: Given): readonly Line<"asks">[] {
  return [...Map.groupBy(calls, placeKey).values()].flatMap((group) => {
    const last = group.at(-1);
    if (!last) return [];
    const { bot, id, place } = last;
    return [{ kind: "asks", bot, sinceMilliseconds: earliest(group.map(({ createdAtMilliseconds }) => createdAtMilliseconds)), call: id, calls: group.length, place, paragraph: shown(last) }];
  });
}

function stoppedOf(bot: number, queue: BotQueue | null, ended: readonly EndedBadly[]): readonly Line<"stopped">[] {
  const waiting = queue?.waiting ?? 0;
  const doubts = queue?.deliveries.filter(({ state }) => state === "unconfirmed") ?? [];
  // After Stop on the page there is nothing to decide about that message. Only its box can hold the next one.
  const interrupted = ended.filter(({ state, wasStopped, reason }) => state === "interrupted" && reason !== reasonTexts.stoppedByUser && (!wasStopped || (waiting > 0 && queue?.box?.because === "stopped")));
  const box = queue && (waiting > 0 || doubts.length > 0) ? queue.box : null;
  if (!doubts.length && !interrupted.length && !box) return [];
  const times = [...interrupted.map(({ endedAtMilliseconds }) => endedAtMilliseconds), ...doubts.map(({ createdAtMilliseconds }) => createdAtMilliseconds)];
  const waitingTimes = queue?.deliveries.filter(({ state }) => state === "waiting").map(({ createdAtMilliseconds }) => createdAtMilliseconds) ?? [];
  return [{ kind: "stopped", bot, sinceMilliseconds: earliest(times.length ? times : waitingTimes), inDoubt: doubts.map(({ id }) => id), interrupted: interrupted.map(endedOf), box, waiting }];
}

function failedOf(bot: number, queue: BotQueue | null, ended: readonly EndedBadly[]): readonly Line<"failed">[] {
  const failures = ended.filter(({ state }) => state === "failed");
  if (!failures.length) return [];
  return [{ kind: "failed", bot, sinceMilliseconds: earliest(failures.map(({ endedAtMilliseconds }) => endedAtMilliseconds)), failures: failures.map(endedOf), lastFailureAtMilliseconds: queue?.stoppedByFailures?.lastFailureAtMilliseconds ?? null }];
}

function isToldBy(reason: WaitReason, lines: readonly InboxLine[]): boolean {
  const has = (...kinds: readonly InboxLine["kind"][]) => lines.some(({ kind }) => kinds.includes(kind));
  if (reason.kind === "boxMayHaveText") return has("stopped");
  if (reason.kind === "questionOpen") return has("question");
  if (reason.kind === "inAnotherTurn") return has("question") || lines.some((line) => line.kind === "stopped" && line.inDoubt.length > 0);
  if (reason.kind === "twoFailedTurns") return has("failed");
  if (reason.kind === "botStarting") return has("oldTerminal");
  return reason.kind === "pairHeld" && has("pair");
}

const ofTurn: readonly WaitReason["kind"][] = ["working", "inAnotherTurn"];
const ofOneMessage: readonly WaitReason["kind"][] = ["inLine", "tooEarly", "limitOfPair", "pairHeld", "waitsTurn", "limit"];

function waitsOf(bot: number, queue: BotQueue | null, { longWaits }: SavedTroubles, others: readonly InboxLine[], hasEnded: boolean): readonly Line<"waits">[] {
  const late = longWaits.filter((wait) => wait.bot === bot);
  const reasons = new Map(queue?.deliveries.map(({ id, waitsBecause }) => [id, waitsBecause]));
  const ofBot = [...reasons.values()].find((reason) => reason && !ofOneMessage.includes(reason.kind)) ?? null;
  const reasonOf = (delivery: number): WaitReason | null => (reasons.has(delivery) ? (reasons.get(delivery) ?? null) : (ofBot ?? (queue ? { kind: "inLine" } : null)));
  const untold = late.filter(({ delivery }) => {
    const reason = reasonOf(delivery);
    return !reason || !isToldBy(reason, others);
  });
  if (!untold.length) return [];
  const known = untold.map(({ delivery }) => reasonOf(delivery));
  const reason = known.find((one) => one && one.kind !== "inLine") ?? known.find((one) => one !== null);
  const why = reason && hasEnded && ofTurn.includes(reason.kind) ? endedText : reason && waitText(reason);
  return [{ kind: "waits", bot, sinceMilliseconds: earliest(untold.map(({ sinceMilliseconds }) => sinceMilliseconds)), messages: untold.length, why: why ?? "the app sees nothing that holds it" }];
}

// A card that waits needs the user when one of the others was removed, or when only a confirmation is missing.
function linesOfWaiting({ number, title, bot, startedAtMilliseconds, waitsFor }: WaitingCard): readonly WaitLine[] {
  const inState = (wanted: string) => waitsFor.filter((card) => stateOfWaited(card).state === wanted).map((card) => card.number);
  const [removed, missing, toConfirm] = [inState("removed"), inState("missing"), inState("toConfirm")];
  const line = { bot, sinceMilliseconds: startedAtMilliseconds, card: { number, title } };
  if (removed.length) return [{ kind: "waitedCardRemoved", ...line, cards: removed }];
  return toConfirm.length && !missing.length ? [{ kind: "confirmDone", ...line, cards: toConfirm }] : [];
}

const lineOfEndedWait = ({ number, title, bot, reason, endedAtMilliseconds, owner }: EndedWait): WaitLine => ({ kind: "waitEnded", bot, sinceMilliseconds: endedAtMilliseconds, card: { number, title }, reason: reasonOfEndedWait(reason), owner });

const order: Readonly<Record<InboxLine["kind"], number>> = { asks: 0, needsUser: 0, checkFailed: 0, checkNeedsUser: 0, waitedCardRemoved: 0, confirmDone: 0, waitEnded: 0, question: 1, off: 1, oldTerminal: 1, stopped: 1, failed: 2, pair: 2, waits: 2, silent: 2, limit: 2 };
const rankOf = (line: InboxLine): number => (line.kind === "failed" && line.lastFailureAtMilliseconds !== null ? 1 : order[line.kind]);

// With an hour, nobody has something to decide: the bots go on by themselves, and the page tells when.
function linesOfLimits({ queue: { limits = [] } }: TeamSeen): readonly Line<"limit">[] {
  return limits.flatMap(({ agent, bots, untilMilliseconds, hasEnded, sinceMilliseconds, nextTryAtMilliseconds }) => {
    const [bot] = bots;
    return bot === undefined || untilMilliseconds !== null || hasEnded ? [] : [{ kind: "limit", bot, agent, bots, sinceMilliseconds, nextTryAtMilliseconds }];
  });
}

// The app closes the question about a limit by itself after the hour, so the user has something to do only when it can't.
function questionLineOf(question: Question, queue: BotQueue | null, { areQuestionsKnown, willClose }: Given): readonly Line<"question">[] {
  const limit = queue?.deliveries.find(({ state }) => state === "arrived")?.limit ?? queue?.laterLimit;
  if (limit && willClose?.(question.bot)) return [];
  return [{ kind: "question", ...question, isKnown: areQuestionsKnown, ...(limit && { limit: { untilMilliseconds: limit.untilMilliseconds, hasEnded: limit.moment === "soon" } }) }];
}

export function linesOf(given: Given): readonly InboxLine[] {
  const { team, troubles, questions } = given;
  const ofBots = team.bots.flatMap(({ id, oldTerminal }): readonly InboxLine[] => {
    const queue = team.queue.bots.find(({ bot }) => bot === id) ?? null;
    const ended = troubles.ended.filter(({ bot }) => bot === id);
    const lines: readonly InboxLine[] = [
      ...questions.filter(({ bot }) => bot === id).flatMap((question) => questionLineOf(question, queue, given)),
      ...troubles.off.filter(({ bot }) => bot === id).map((off) => ({ kind: "off", ...off }) as const),
      ...(oldTerminal ? [{ kind: "oldTerminal", bot: id, sinceMilliseconds: oldTerminal.restoredAtMilliseconds, address: oldTerminal.address, createdAtMilliseconds: oldTerminal.createdAtMilliseconds } as const] : []),
      ...stoppedOf(id, queue, ended),
      ...failedOf(id, queue, ended),
      ...troubles.pairs.filter(({ bot }) => bot === id).map((pair) => ({ kind: "pair", ...pair }) as const),
    ];
    const withPairs = [...lines, ...troubles.pairs.filter(({ other }) => other === id).map((pair) => ({ kind: "pair", ...pair }) as const)];
    return [...lines, ...waitsOf(id, queue, troubles, withPairs, given.hasEnded?.(id) ?? false)];
  });
  return [...linesOfCalls(given), ...given.runQuestions.map(({ project: _project, ...line }) => ({ kind: "needsUser", ...line }) as const), ...given.pendingChecks, ...given.waiting.flatMap(linesOfWaiting), ...given.endedWaits.map(lineOfEndedWait), ...ofBots, ...(given.silences ?? []).map(({ progress: _progress, ...silence }) => ({ kind: "silent", ...silence }) as const), ...linesOfLimits(team)].toSorted((one, other) => rankOf(one) - rankOf(other) || one.sinceMilliseconds - other.sinceMilliseconds);
}

export type InboxLinesOptions = {
  readonly store: Pick<InboxStore, "calls" | "questions" | "pendingChecks" | "troubles">;
  readonly waits: Pick<WaitStore, "waiting" | "endedWaits">;
  readonly crashes?: Pick<Crashes, "open">;
  readonly user: { readonly name: string; readonly isUserName: (name: string) => boolean } | null;
  readonly isConnected: () => boolean;
  readonly agents: () => readonly Pick<LiveAgent, "address" | "statusChangedAtMilliseconds">[];
  readonly hasEnded?: (bot: number) => boolean;
  readonly silences?: () => readonly Silence[];
  readonly willClose?: (bot: number) => boolean;
  readonly now: () => number;
};

export function createInboxLines({ store, waits, crashes, user, isConnected, agents, hasEnded, silences, willClose, now }: InboxLinesOptions): (team: TeamSeen) => InboxView {
  let questions: readonly Question[] = [];
  let cuts: ReadonlyMap<string, string> = new Map();

  function questionsNow({ bots }: TeamSeen): readonly Question[] {
    const asking = bots.filter(({ state }) => state.kind === "asking");
    if (!asking.length) return [];
    const changed = new Map(agents().map(({ address, statusChangedAtMilliseconds }) => [address, statusChangedAtMilliseconds]));
    return asking.flatMap(({ id, address }) => {
      const known = questions.find(({ bot }) => bot === id)?.sinceMilliseconds;
      return address === null ? [] : [{ bot: id, address, sinceMilliseconds: changed.get(address) ?? known ?? now() }];
    });
  }

  return (team) => {
    const areQuestionsKnown = isConnected();
    if (areQuestionsKnown) questions = questionsNow(team);
    const cutsNow = new Map<string, string>();
    const shown = ({ id, project, paragraph }: UserCall): string => {
      const names = team.bots.filter((bot) => bot.project === project).map(({ name }) => name);
      const key = JSON.stringify([id, user?.name, names]);
      const cut = cuts.get(key) ?? cutAroundCall(paragraph, user?.name ?? "", names, longestShown);
      cutsNow.set(key, cut);
      return cut;
    };
    const lines = linesOf({ team, calls: store.calls(), runQuestions: store.questions(), pendingChecks: store.pendingChecks(), waiting: waits.waiting(null), endedWaits: waits.endedWaits(), troubles: store.troubles(now()), questions, areQuestionsKnown, shown, hasEnded, silences: silences?.() ?? [], willClose });
    cuts = cutsNow;
    const cutTurns = crashes?.open().map(({ id, sinceMilliseconds, turns }) => ({ crash: id, sinceMilliseconds, turns: turns.map(({ bot, delivery, run, message, stays }) => ({ bot, delivery, card: run?.card.number ?? null, title: run?.title ?? null, message: run ? null : { author: message.author, bot: message.bot, firstWords: firstWordsOf(message.text) }, stays })) })) ?? [];
    return {
      lines,
      areQuestionsKnown,
      botsWithNameOfUser: user ? team.bots.filter(({ name }) => user.isUserName(name)).map(({ id }) => id) : [],
      ...(cutTurns.length > 0 && { crashes: cutTurns }),
    };
  };
}
