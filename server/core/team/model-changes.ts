import type { AcceptedWorks, BeforeClosing, BotModelChange, BotModelRefusal, ChangeAuthor, ChangeEnd, ChosenModel, ModelAndEffort, ModelOption, Models, ModelState, ModelStore, OptionsRead, QuestionAnswer, SavedModelChange } from "../ports/models.ts";
import type { BotStart, BotStop } from "../ports/bot-orders.ts";
import type { SessionBot, SessionStore } from "../ports/sessions.ts";
import type { Terminal, Terminals } from "../ports/terminals.ts";
import type { BackgroundFollower } from "./background.ts";
import type { DeliveringOptions } from "./delivering.ts";
import { beforeOf, caseOf, type ChangeRefusal, isChanging, isSamePair, type ModelCase, type ModelNow, nowOf, optionOf, presentOf, refusalOfWorks, type SeenBot, type TurnWait, waitOf } from "./model-rules.ts";
import type { Choice, ChoiceRefusal } from "./old-conversations.ts";
import { type BotState, isSameTerminal, stoppedSinceOf } from "./rules.ts";
import { terminalOf } from "./seen.ts";
import type { Sessions, StartedAsBot, StoppedAsBot, TeamProgram, TurnedOn } from "./sessions.ts";

const lookInterval = 1000;
const answerIsGoodFor = 5 * 60_000;
const longestClosing = 30_000;
const longestOpening = 90_000;
const longestReturn = 30_000;
const quietAfterKeys = 2000;
const stopTries = 40;
const stopTryInterval = 500;

export type ModelChangesOptions = {
  readonly models: ModelStore;
  readonly sessions: Pick<SessionStore, "bot" | "startRefusal">;
  readonly live: Pick<Sessions, "stateOf" | "look" | "turnOn" | "startObstacle" | "startAsBot" | "refusalOf" | "turnOff" | "stopAsBot" | "remove" | "closeOfChange">;
  readonly programs: ReadonlyMap<string, TeamProgram>;
  readonly background: Pick<BackgroundFollower, "viewOf" | "isAtRest" | "lookForRest" | "lookNow">;
  readonly terminals: Pick<Terminals, "read">;
  readonly listed: () => readonly Terminal[];
  readonly boxOf: DeliveringOptions["boxOf"];
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onChange: () => void;
  readonly onSettled: (bot: number) => void;
  readonly onError: (bot: number, error: unknown) => void;
};

export type ChangeView = { readonly id: number; readonly to: ModelAndEffort; readonly from: ModelAndEffort | null; readonly by: ChangeAuthor | null } &
  ({ readonly kind: "waiting"; readonly waitsFor: TurnWait | "start"; readonly askedAtMilliseconds: number } | { readonly kind: "changing" } | (EndView & { readonly endedAtMilliseconds: number }));
type EndView = { readonly kind: "done"; readonly confirmation: "nextAnswer" | "confirmed" } | Exclude<ChangeEnd, { readonly kind: "done" }>;

export type ModelView = {
  readonly now: ModelNow;
  readonly chosen: ModelAndEffort | null;
  readonly before: (ModelAndEffort & { readonly change: number }) | null;
  readonly change: ChangeView | null;
  readonly case: ModelCase;
  readonly heldUntilMilliseconds: number | null;
};

export type ModelRequest = { readonly request: string; readonly to: ChosenModel; readonly accepts: AcceptedWorks };
export type Asked = { readonly kind: "saved"; readonly change: number } | { readonly kind: ChangeRefusal };
export type AskedAsBot =
  | { readonly kind: "saved"; readonly isOn: boolean }
  | BotModelRefusal
  | { readonly kind: "botCantChange" | "alreadyUses" | "notSupported" }
  | { readonly kind: "optionNotFound"; readonly options: readonly ModelOption[] };
// "change" is the open or the last one, also when the user closed its line on the page.
export type ModelsForBot = { readonly kind: "models"; readonly options: readonly ModelOption[]; readonly model: ModelView; readonly change: ChangeView | null } | { readonly kind: "callerNotFound" | "notFound" };
export type OptionsAnswer = { readonly kind: "options"; readonly options: readonly ModelOption[]; readonly present: number | null } | { readonly kind: "botNotFound" | "botCantChange" };

export type ModelChanges = {
  readonly viewOf: (bot: number) => ModelView | null;
  // Asks the agent for its list, once. The other functions see only a list that was read.
  readonly readOptions: (bot: number) => Promise<OptionsRead>;
  readonly readOptionsFor: (session: number, name: string) => Promise<OptionsRead>;
  readonly optionsOf: (bot: number) => OptionsAnswer;
  readonly change: (bot: number, asked: ModelRequest) => Asked;
  readonly changeAsBot: (asked: BotModelChange) => AskedAsBot;
  readonly modelsFor: (session: number, name: string) => ModelsForBot;
  readonly undo: (change: number, request: string) => Asked;
  readonly cancel: (change: number) => ReturnType<ModelStore["cancel"]>;
  readonly hide: (change: number) => ReturnType<ModelStore["hide"]>;
  readonly turnOn: (bot: number, choice?: Choice) => Promise<TurnedOn | { readonly kind: "modelChanging" }>;
  readonly turnOff: (bot: number) => Promise<Awaited<ReturnType<Sessions["turnOff"]>> | "modelChanging">;
  readonly startAsBot: (start: BotStart) => Promise<StartedAsBot | { readonly kind: "modelChanging" }>;
  // Tries again for up to 20 s while the model changes.
  readonly stopAsBot: (stop: BotStop) => Promise<StoppedAsBot>;
  readonly remove: (bot: number) => Promise<Awaited<ReturnType<Sessions["remove"]>> | "modelChanging">;
  readonly start: () => void;
  readonly stop: () => void;
};

function endOf(end: ChangeEnd, hasAnswered: boolean): EndView {
  if (end.kind === "done") return { kind: "done", confirmation: hasAnswered ? "confirmed" : "nextAnswer" };
  return end.kind === "refused" ? { kind: "refused", words: end.words } : { kind: "failed", reason: end.reason, words: end.words };
}

// "isSaid": the agent itself says which model the conversation has, so no answer has to confirm it.
function changeOf(bot: SessionBot, state: ModelState, before: BeforeClosing, seen: SeenBot, isSaid: boolean): ChangeView | null {
  const change = state.open ?? state.last;
  if (!change) return null;
  const { id, to, from, by } = change;
  if (change.kind === "waiting") return { id, to, from, by, kind: "waiting", waitsFor: bot.isOn ? (waitOf(before, seen, change.accepts) ?? "turn") : "start", askedAtMilliseconds: change.askedAtMilliseconds };
  if (!("endedAtMilliseconds" in change)) return { id, to, from, by, kind: "changing" };
  return { id, to, from, by, ...endOf(change, isSaid || (bot.session !== null && state.used !== null)), endedAtMilliseconds: change.endedAtMilliseconds };
}

const isStarted = (state: BotState | null): boolean => state?.kind === "ready" || state?.kind === "asking";

const usesAlready = (bot: SessionBot, state: ModelState, to: ChosenModel): boolean => isSamePair(presentOf(nowOf(state, bot.session !== null)), to) && (state.chosen === null || isSamePair(state.chosen, to));

export function createModelChanges(options: ModelChangesOptions): ModelChanges {
  const { models, sessions, live, programs, background, terminals, listed, boxOf, now, after, onChange, onSettled, onError } = options;
  const running = new Set<number>();
  const lastUses = new Map<number, { readonly uses: number; readonly sinceMilliseconds: number }>();
  const questions = new Map<string, Promise<QuestionAnswer | null>>();
  const startedAtMilliseconds = now();
  let cancelLook: (() => void) | null = null;
  let isStopped = false;

  const modelsOf = (bot: SessionBot): Models | null => programs.get(bot.agent)?.models ?? null;
  const isSaidByAgent = (bot: SessionBot): boolean => modelsOf(bot)?.changeIn !== undefined;

  function seenOf(bot: SessionBot, terminal: Terminal | null, isAtRest: boolean): SeenBot {
    const box = terminal && boxOf(terminal.session);
    return {
      state: live.stateOf(bot.id, terminal)?.kind ?? "stuck",
      status: terminal?.status ?? null,
      isAtRest,
      hasText: box !== null && (box.wasStopped || box.hasTypedText),
      background: background.viewOf(bot.id, bot.session?.id ?? null, terminal ? stoppedSinceOf(terminal) : null),
    };
  }

  function seenNow(bot: SessionBot): SeenBot {
    return seenOf(bot, terminalOf(bot, listed()), bot.session !== null && background.isAtRest(bot.id, bot.session.id));
  }

  // The reading right before the terminal is closed: nothing of it comes from what the server already knew.
  async function readBot(id: number): Promise<{ readonly seen: SeenBot; readonly session: number; readonly isUntouched: () => boolean } | null> {
    const bot = sessions.bot(id);
    if (!bot?.session?.terminal) return null;
    const { id: session, terminal: known } = bot.session;
    const { uses } = boxOf(known);
    await background.lookNow(id);
    const isWorking = (await terminals.read(known.address))?.status?.state === "working";
    const isAtRest = isWorking && (await background.lookForRest(id));
    const terminal = await terminals.read(known.address);
    if (!isSameTerminal(terminal, known) || !terminal.isLive) return null;
    const last = lastUses.get(session) ?? { uses: 0, sinceMilliseconds: -Infinity };
    const use = last.uses === uses ? last : { uses, sinceMilliseconds: now() };
    lastUses.set(session, use);
    const isQuiet = now() - use.sinceMilliseconds >= quietAfterKeys;
    return { session, seen: seenOf(bot, terminal, isAtRest && terminal.status?.state === "working"), isUntouched: () => isQuiet && boxOf(known).uses === uses };
  }

  const canGo = (read: NonNullable<Awaited<ReturnType<typeof readBot>>>, accepts: AcceptedWorks) => (before: BeforeClosing) => before.isOn && before.session === read.session && read.isUntouched() && waitOf(before, read.seen, accepts) === null;

  // A question is only about the model, so two bots of the same agent that wait for the same one share it.
  function questionTo({ agent }: SessionBot, asked: Models, to: ChosenModel): Promise<QuestionAnswer | null> {
    const key = JSON.stringify([agent, to.model]);
    const open = questions.get(key);
    if (open) return open;
    const answer = asked.ask(to).catch(() => null).finally(() => questions.delete(key));
    questions.set(key, answer);
    return answer;
  }

  async function askModel({ id, bot, to }: SavedModelChange): Promise<boolean> {
    const asked = sessions.bot(bot);
    const known = asked && modelsOf(asked);
    const answer = known && (await questionTo(asked, known, to));
    if (isStopped) return false;
    if (answer?.kind === "accepted") {
      models.answered(id, now());
      return true;
    }
    models.end(id, answer ?? { kind: "failed", reason: "agentError", words: null }, now());
    onSettled(bot);
    return false;
  }

  async function tryToClose(change: SavedModelChange): Promise<void> {
    const { id, bot, accepts, answeredAtMilliseconds: answeredAt } = change;
    const first = await readBot(bot);
    if (!first || isStopped || !models.step(id, "waiting", "asking", canGo(first, accepts), now())) return;
    onChange();
    const isFresh = answeredAt !== null && now() - answeredAt < answerIsGoodFor;
    if (!isFresh && !(await askModel(change))) return;
    const last = await readBot(bot).catch(() => null);
    if (isStopped) return;
    if (!last || !models.step(id, "asking", "closing", canGo(last, accepts), now())) {
      models.step(id, "asking", "waiting", () => true, now());
      return onSettled(bot);
    }
    await closeNow(bot, last.session);
  }

  async function closeNow(bot: number, session: number): Promise<void> {
    await live.closeOfChange(bot, session);
    await live.look(bot);
  }

  const isLater = ({ stepAtMilliseconds }: SavedModelChange, milliseconds: number): boolean => now() - Math.max(stepAtMilliseconds, startedAtMilliseconds) >= milliseconds;

  function lookAtWaiting(change: SavedModelChange): Promise<void> | null {
    const bot = sessions.bot(change.bot);
    if (!bot?.isOn || waitOf(models.before(bot.id), seenNow(bot), change.accepts)) return null;
    return tryToClose(change);
  }

  function fail({ id, bot }: SavedModelChange, reason: "notClosed" | "notOpened"): void {
    models.end(id, { kind: "failed", reason, words: null }, now());
    onSettled(bot);
  }

  // The terminal is still open, because hc didn't close it or the server stopped before. The bot may be working again.
  async function closeAgain({ id, bot, accepts }: SavedModelChange): Promise<void> {
    const read = await readBot(bot);
    if (isStopped) return;
    if (!read) return live.look(bot);
    if (models.step(id, "closing", "closing", canGo(read, accepts), now())) return closeNow(bot, read.session);
    models.step(id, "closing", "waiting", () => true, now());
    onSettled(bot);
  }

  async function lookAtClosing(change: SavedModelChange): Promise<void> {
    await closeAgain(change).catch(() => undefined);
    if (!isStopped && isLater(change, longestClosing) && models.byId(change.id)?.kind === "closing") fail(change, "notClosed");
  }

  function finish({ id, bot }: SavedModelChange): void {
    models.end(id, { kind: "done" }, now());
    onSettled(bot);
  }

  async function lookAtOpening(change: SavedModelChange): Promise<void> {
    const { id, opens } = change;
    const bot = sessions.bot(change.bot);
    if (!bot) return;
    const isReady = (terminal: Terminal | null) => bot.session !== null && bot.session.id === opens && isStarted(live.stateOf(bot.id, terminal));
    if (isReady(terminalOf(bot, listed()))) return finish(change);
    const isLate = isLater(change, longestOpening);
    if (!bot.isOn && (opens !== null || isLate)) return fail(change, "notOpened");
    if (!isLate) return bot.session === null && bot.isOn ? live.look(bot.id).catch(() => undefined) : undefined;
    if (bot.session === null) return fail(change, "notOpened");
    // The list can be old, so only a reading of now says that the agent didn't start.
    const isUnknown = await live.look(bot.id).then(() => false, () => true);
    const known = sessions.bot(bot.id)?.session?.terminal;
    const terminal = known && !isUnknown ? await terminals.read(known.address).catch(() => undefined) : null;
    if (isUnknown || terminal === undefined || isStopped || models.byId(id)?.kind !== "opening") return;
    if (isReady(terminal)) return finish(change);
    models.willClose(id, bot.session.id);
    await live.closeOfChange(bot.id, bot.session.id).catch(() => undefined);
    if (models.byId(id)?.kind === "opening") return isLater(change, longestOpening + longestReturn) ? fail(change, "notOpened") : undefined;
    await live.look(bot.id).catch(() => undefined);
    onSettled(bot.id);
  }

  function workOn(change: SavedModelChange): Promise<void> | null {
    if (change.kind === "waiting") return lookAtWaiting(change);
    if (change.kind === "closing") return lookAtClosing(change);
    if (change.kind === "opening") return lookAtOpening(change);
    models.step(change.id, "asking", "waiting", () => true, now());
    return null;
  }

  function look(change: SavedModelChange): void {
    if (running.has(change.bot)) return;
    const work = workOn(change);
    if (!work) return;
    running.add(change.bot);
    void work.catch((error: unknown) => onError(change.bot, error)).then(() => {
      running.delete(change.bot);
      if (!isStopped) onChange();
    });
  }

  function lookAtAll(): void {
    cancelLook?.();
    cancelLook = null;
    if (isStopped) return;
    let open: readonly SavedModelChange[] = [];
    try {
      open = models.open();
      open.forEach(look);
    } catch (error) {
      onError(0, error);
      cancelLook = after(lookInterval, lookAtAll);
      return;
    }
    if (open.length) cancelLook = after(lookInterval, lookAtAll);
  }

  function viewOf(id: number): ModelView | null {
    const bot = sessions.bot(id);
    const state = bot && models.state(id);
    if (!bot || !state) return null;
    const present = nowOf(state, bot.session !== null);
    const [before, seen, supported] = [models.before(id), seenNow(bot), modelsOf(bot)];
    return {
      now: present,
      chosen: present.kind === "answered" && state.chosen && !isSamePair(state.chosen, presentOf(present)) ? state.chosen : null,
      before: beforeOf(supported ? supported.options : [], state),
      change: state.open === null && state.last?.isHidden ? null : changeOf(bot, state, before, seen, isSaidByAgent(bot)),
      case: isChanging(state.open) ? { kind: "cantChange" } : caseOf(supported !== null, before, seen),
      heldUntilMilliseconds: state.undoneUntilMilliseconds !== null && state.undoneUntilMilliseconds > now() ? state.undoneUntilMilliseconds : null,
    };
  }

  function begin(bot: SessionBot, asked: ModelRequest, undoes: number | null): Asked {
    const state = models.state(bot.id);
    const saved = state && models.begin({ request: asked.request, bot: bot.id, to: asked.to, from: presentOf(nowOf(state, bot.session !== null)), accepts: asked.accepts, undoes }, now());
    if (!saved) return { kind: "botNotFound" };
    if (saved.kind === "changing") return { kind: "modelChanging" };
    lookAtAll();
    onChange();
    return { kind: "saved", change: saved.id };
  }

  function refusalOf(bot: SessionBot): ChangeRefusal | null {
    if (isChanging(models.state(bot.id)?.open ?? null)) return "modelChanging";
    return ["cantChange", "notSupported"].includes(viewOf(bot.id)?.case.kind ?? "cantChange") ? "botCantChange" : null;
  }

  function ask(id: number, asked: ModelRequest): Asked {
    const known = models.byRequest(asked.request);
    if (known) return known.bot === id && known.undoes === null && isSamePair(known.to, asked.to) && JSON.stringify(known.accepts) === JSON.stringify(asked.accepts) ? { kind: "saved", change: known.id } : { kind: "requestReused" };
    const bot = sessions.bot(id);
    const state = bot && models.state(id);
    if (!bot || !state) return { kind: "botNotFound" };
    const refusal = refusalOf(bot);
    if (refusal) return { kind: refusal };
    if (!optionOf(modelsOf(bot)?.options ?? [], asked.to)) return { kind: "optionNotFound" };
    if (usesAlready(bot, state, asked.to)) return { kind: "alreadyUses" };
    return refusalOfWorks(asked.accepts, seenNow(bot).background) ? { kind: "worksChanged" } : begin(bot, asked, null);
  }

  // From the row that this saves on, a change of a bot is the same as one of the user that accepted to stop no work.
  function changeAsBot(asked: BotModelChange): AskedAsBot {
    const allowed = models.mayBeginAsBot(asked, now());
    if (allowed.kind !== "allowed") return allowed;
    const bot = sessions.bot(allowed.bot);
    const state = bot && models.state(bot.id);
    if (!bot || !state) return { kind: "notFound" };
    const known = modelsOf(bot);
    if (!known) return { kind: "notSupported" };
    if (!optionOf(known.options ?? [], asked.to)) return { kind: "optionNotFound", options: known.options ?? [] };
    if (refusalOf(bot)) return { kind: "botCantChange" };
    // With one of its own waiting, going back to the present model is how the bot takes it back.
    if (!state.open && usesAlready(bot, state, asked.to)) return { kind: "alreadyUses" };
    const saved = models.beginAsBot(asked, presentOf(nowOf(state, bot.session !== null)), now());
    if (saved.kind !== "saved") return saved;
    lookAtAll();
    onChange();
    return { kind: "saved", isOn: bot.isOn };
  }

  function modelsFor(session: number, name: string): ModelsForBot {
    const found = models.botFor(session, name);
    if (found.kind !== "found") return found;
    const bot = sessions.bot(found.bot);
    const [state, model] = [bot && models.state(bot.id), bot && viewOf(bot.id)];
    if (!bot || !state || !model) return { kind: "notFound" };
    return { kind: "models", options: modelsOf(bot)?.options ?? [], model, change: changeOf(bot, state, models.before(bot.id), seenNow(bot), isSaidByAgent(bot)) };
  }

  function undo(undone: number, request: string): Asked {
    const known = models.byRequest(request);
    if (known) return known.undoes === undone ? { kind: "saved", change: known.id } : { kind: "requestReused" };
    const old = models.byId(undone);
    const bot = old && sessions.bot(old.bot);
    const state = bot && models.state(bot.id);
    if (!bot || !state) return { kind: "changeNotFound" };
    const refusal = refusalOf(bot);
    if (refusal) return { kind: refusal };
    const to = beforeOf(modelsOf(bot)?.options ?? null, state);
    if (to?.change !== undone) return { kind: "changeReplaced" };
    const { background: works } = seenNow(bot);
    if (works.kind === "notKnown" || works.total > 0) return { kind: "wouldStopWork" };
    return begin(bot, { request, to: { model: to.model, effort: to.effort }, accepts: { kind: "wait" } }, undone);
  }

  // The bot is off, so nothing stops while the model is asked. If it is refused, the bot opens with the one before.
  async function chooseBeforeStart(id: number): Promise<void> {
    const waiting = models.state(id)?.open;
    if (waiting?.kind !== "waiting" || !models.step(waiting.id, "waiting", "asking", (before) => before.session === null, now())) return;
    onChange();
    if (await askModel(waiting)) models.chooseForStart(waiting.id, now());
  }

  async function openWith<Result extends { readonly kind: string }>(id: number, turnOn: () => Promise<Result>, notOpened: (open: SavedModelChange) => void, choice?: Choice): Promise<Result | ChoiceRefusal | { readonly kind: "modelChanging" }> {
    if (running.has(id) || isChanging(models.state(id)?.open ?? null)) return { kind: "modelChanging" };
    const bot = sessions.bot(id);
    // An archived bot is refused before the model is asked, and its choice goes on waiting.
    if (bot?.isOn !== false || bot.archivedAtMilliseconds !== null) return turnOn();
    running.add(id);
    try {
      // A choice that is refused says nothing about the model, which goes on waiting.
      const refusal = choice || models.state(id)?.open ? await live.refusalOf(id, choice) : null;
      if (refusal) return refusal;
      await chooseBeforeStart(id);
      const result = await turnOn();
      const open = models.state(id)?.open;
      if (result.kind !== "turnedOn" && open?.kind === "opening") notOpened(open);
      return result;
    } catch (error) {
      const open = models.state(id)?.open;
      if (open?.kind === "opening" && open.opens === null) notOpened(open);
      throw error;
    } finally {
      running.delete(id);
      lookAtAll();
    }
  }

  const turnOn = (id: number, choice?: Choice) => openWith(id, () => live.turnOn(id, choice), (open) => fail(open, "notOpened"), choice);

  // The change of model was asked for apart from this start, so a start that a bot asked for and that opens nothing leaves it waiting.
  async function startAsBot(start: BotStart): Promise<StartedAsBot | { readonly kind: "modelChanging" }> {
    const refusal = sessions.startRefusal(start, now());
    if (refusal) return refusal;
    const obstacle = models.state(start.bot)?.open ? await live.startObstacle(start) : null;
    return obstacle ?? openWith(start.bot, () => live.startAsBot(start), (open) => void (models.waitAgain(open.id, now()) || fail(open, "notOpened")));
  }

  async function stopAsBot(stop: BotStop, triesLeft = stopTries): Promise<StoppedAsBot> {
    const result = await live.stopAsBot(stop, () => isChanging(models.state(stop.bot)?.open ?? null));
    // A bot that is being opened is still off while its model is asked.
    const isOpening = result.kind === "alreadyOff" && running.has(stop.bot);
    if (result.kind !== "modelChanging" && !isOpening) return result;
    if (triesLeft === 0) return { kind: "modelChanging" };
    await new Promise<void>((resolve) => void after(stopTryInterval, resolve));
    return stopAsBot(stop, triesLeft - 1);
  }

  const unlessChanging = <Value>(action: (id: number) => Promise<Value>) => async (id: number): Promise<Value | "modelChanging"> => (isChanging(models.state(id)?.open ?? null) ? "modelChanging" : action(id));

  async function readOptions(id: number): Promise<OptionsRead> {
    const bot = sessions.bot(id);
    const known = bot && modelsOf(bot);
    if (!known?.readOptions) return { kind: "read" };
    const wasKnown = known.options !== null;
    const read = await known.readOptions();
    if (!wasKnown && read.kind === "read" && !isStopped) onChange();
    return read;
  }

  async function readOptionsFor(session: number, name: string): Promise<OptionsRead> {
    const found = models.botFor(session, name);
    return found.kind === "found" ? readOptions(found.bot) : { kind: "read" };
  }

  return {
    viewOf,
    readOptions,
    readOptionsFor,
    optionsOf: (id) => {
      const bot = sessions.bot(id);
      const state = bot && models.state(id);
      if (!bot || !state) return { kind: "botNotFound" };
      const known = modelsOf(bot);
      if (!known) return { kind: "botCantChange" };
      const offered = known.options ?? [];
      const place = offered.findIndex(({ model }) => model === presentOf(nowOf(state, bot.session !== null))?.model);
      return { kind: "options", options: offered, present: place === -1 ? null : place };
    },
    change: ask,
    changeAsBot,
    modelsFor,
    undo,
    cancel: (id) => {
      const result = models.cancel(id, now());
      const bot = result === "cancelled" ? models.byId(id)?.bot : undefined;
      if (bot !== undefined) onSettled(bot);
      onChange();
      return result;
    },
    hide: (id) => {
      const result = models.hide(id, now());
      onChange();
      return result;
    },
    turnOn,
    turnOff: unlessChanging(live.turnOff),
    startAsBot,
    stopAsBot: (stop) => stopAsBot(stop),
    remove: unlessChanging(live.remove),
    start: lookAtAll,
    stop: () => {
      isStopped = true;
      cancelLook?.();
    },
  };
}
