import { whyNoMessageBox } from "../agents/view.ts";
import type { Conversations } from "../ports/conversations.ts";
import type { Delivery, Letter, Line, QueueStore } from "../ports/deliveries.ts";
import type { BotSession, SessionBot, SessionStore } from "../ports/sessions.ts";
import type { Session, Terminal, Terminals } from "../ports/terminals.ts";
import { afterEvent, type DeliveryEvent } from "./delivery.ts";
import { pairLimitOf } from "./pairs.ts";
import { chooseDelivery, type Seen } from "./queue.ts";
import { hasLabelsOf, isSameTerminal } from "./rules.ts";
import type { Sessions, TeamProgram } from "./sessions.ts";
import { goOnText, textToSend } from "./text.ts";
import { hasStopped, isTurnOver } from "./turn-end.ts";
import { createTurnReader, type ReadTurn } from "./turn-reader.ts";

const soon = 1000;
const afterError = 5000;
const longestAfterError = 60_000;
const longestCall = 12_000;
const longestReading = 30_000;
const freshFor = 1000;

export type DeliveringOptions = {
  readonly team: string;
  readonly sessions: Pick<SessionStore, "bots" | "bot">;
  readonly queue: Pick<QueueStore, "openOf" | "cancelledInDoubt" | "hasWaiting" | "claim" | "change">;
  readonly live: Pick<Sessions, "stateOf" | "followConversation">;
  readonly terminals: Pick<Terminals, "read" | "send">;
  readonly programs: ReadonlyMap<string, TeamProgram>;
  readonly boxOf: (session: Session) => { readonly wasStopped: boolean; readonly hasTypedText: boolean; readonly uses: number };
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly newMark: () => string;
  readonly onError: (bot: number, error: unknown) => void;
};

export type Delivering = {
  readonly look: (bot: number) => void;
  readonly lookAtAll: () => void;
  readonly stop: () => Promise<void>;
};

type Place = { readonly bot: SessionBot; readonly program: TeamProgram; readonly terminal: Terminal | null; readonly wasUsed: () => boolean };
type Cause = "change" | "time";
type Work = { asked: Cause | null; errorsInRow: number; running: Promise<void> | null; cancel: (() => void) | null };

const earliest = (times: readonly (number | null)[]): number | null => times.reduce((first, time) => (first === null || (time !== null && time < first) ? time : first), null);

function endedIn({ session }: SessionBot, terminal: Terminal | null, delivery: Delivery): boolean {
  if (session?.id !== delivery.session) return true;
  return session?.terminal !== null && session?.terminal !== undefined && !(isSameTerminal(terminal, session.terminal) && terminal.isLive);
}

function timeOfNextTry({ waiting, open, pairs }: Line, now: number): number | null {
  const times = (open ? [open] : waiting).flatMap(({ author, retries }) => {
    const pair = author.kind === "bot" ? pairs.get(author.bot) : undefined;
    const limit = pair && pairLimitOf(pair.sentAtMilliseconds, pair.hold, now);
    return [retries.nextAtMilliseconds, limit?.kind === "limited" ? limit.untilMilliseconds : null];
  });
  return earliest(times.filter((time) => time !== null && time > now));
}

export function createDelivering(options: DeliveringOptions): Delivering {
  const { team, sessions, queue, live, terminals, programs, boxOf, now, after, newMark, onError } = options;
  const reader = createTurnReader(now);
  const works = new Map<number, Work>();
  let isStopped = false;

  async function inTime<Value>(milliseconds: number, what: string, work: Promise<Value>): Promise<Value> {
    const limit = Promise.withResolvers<never>();
    const cancel = after(milliseconds, () => limit.reject(new Error(`${what} didn't answer in ${milliseconds / 1000} s`)));
    return Promise.race([work, limit.promise]).finally(cancel);
  }

  const readTerminal = async (session: Session | null): Promise<Terminal | null> => session && inTime(longestCall, "hc get", terminals.read(session.address));

  const tell = (delivery: Delivery, event: DeliveryEvent) => queue.change(delivery.id, (saved, time) => afterEvent(saved, event, time), now());

  function readTurn({ bot, program }: Place, delivery: Delivery): Promise<ReadTurn | null> {
    const { text: mark = "", sendingAtMilliseconds = 0 } = delivery.marks.at(-1) ?? {};
    const conversations: Conversations = program.conversations;
    const isPresent = delivery.session === bot.session?.id;
    const find = () => inTime(longestReading, "the conversation", isPresent ? live.followConversation(bot.id, mark, sendingAtMilliseconds) : conversations.find(bot.folder, mark, sendingAtMilliseconds));
    const read: Conversations["read"] = (...asked) => inTime(longestReading, "the conversation", conversations.read(...asked));
    return reader.read({ bot: bot.id, delivery: delivery.id, mark, folder: bot.folder, conversations: { read }, find });
  }

  async function follow(place: Place, delivery: Delivery): Promise<number | null> {
    const { bot, terminal } = place;
    const mark = delivery.marks.at(-1)?.text ?? "";
    const status = terminal?.status?.state ?? null;
    const hasEnded = endedIn(bot, terminal, delivery);
    if (!hasEnded && delivery.state === "arrived" && !hasStopped(status)) return null;
    const read = await readTurn(place, delivery);
    if (hasEnded) {
      const change = tell(delivery, { kind: "terminalEnded", mark, turn: read?.turn ?? { kind: "absent" } });
      return change?.delivery.state === "arrived" ? now() : null;
    }
    if (!read) {
      tell(delivery, { kind: "markMissing", mark });
      return delivery.state === "sending" ? now() + soon : null;
    }
    if (delivery.state !== "arrived") {
      tell(delivery, { kind: "markFound", mark });
      return now();
    }
    const still = { status, statusChangedAtMilliseconds: terminal?.statusChangedAtMilliseconds ?? now(), conversationChangedAtMilliseconds: read.changedAtMilliseconds };
    if (!isTurnOver(read.turn, still, now())) return now() + soon;
    return tell(delivery, { kind: "turnRead", mark, turn: read.turn }) ? now() : null;
  }

  function seenIn({ bot, program, terminal }: Place, session: BotSession): Seen | null {
    if (!terminal || !session.terminal || !isSameTerminal(terminal, session.terminal)) return null;
    const box = boxOf(terminal.session);
    const isOurs = hasLabelsOf(terminal, team, session.id);
    return {
      session: session.id,
      isReady: live.stateOf(bot.id, terminal)?.kind === "ready",
      wasStopped: box.wasStopped,
      hasTypedText: box.hasTypedText,
      terminal: isOurs ? whyNoMessageBox({ ...terminal, labels: {} }, true, [program.agent]) : "anotherTerminal",
      status: terminal.status?.state ?? null,
    };
  }

  async function findLate({ bot, program }: Place, delivery: Delivery): Promise<void> {
    for (const { text: mark, sendingAtMilliseconds } of delivery.marks.filter(({ arrivedAtMilliseconds }) => arrivedAtMilliseconds === null)) {
      if (await inTime(longestReading, "the conversation", program.conversations.find(bot.folder, mark, sendingAtMilliseconds))) tell(delivery, { kind: "markFound", mark });
    }
  }

  async function type(terminal: Terminal, { delivery, room, text, from }: Letter): Promise<void> {
    const { text: mark = "", kind = "message" } = delivery.marks.at(-1) ?? {};
    const message = room === null ? textToSend(text, { mark, from }) : text;
    const letter = kind === "goOn" ? textToSend(goOnText, { mark, from: "app" }) : message;
    const report = await inTime(longestCall, "hc send", terminals.send(terminal.session.address, letter, { onlyIfIdle: terminal.status?.state === "idle" }));
    tell(delivery, { kind: "sendAnswered", mark, report });
  }

  async function send(place: Place): Promise<number | null> {
    const { bot, terminal } = place;
    const seen = bot.session && seenIn(place, bot.session);
    if (!terminal || !seen || isStopped) return null;
    if (place.wasUsed()) return now() + soon;
    let next: number | null = null;
    const letter = queue.claim(bot.id, (line) => {
      const canSendLater = !line.isPaused && line.isBotOn && seen.isReady && !line.session?.held && !seen.wasStopped && !seen.hasTypedText && !seen.terminal && hasStopped(seen.status);
      next = canSendLater ? timeOfNextTry(line, now()) : null;
      return chooseDelivery(line, seen, newMark(), now());
    }, now());
    if (!letter) return next;
    await type(terminal, letter);
    return now() + soon;
  }

  async function step(id: number, cause: Cause): Promise<number | null> {
    const bot = sessions.bot(id);
    const program = programs.get(bot?.agent ?? "");
    if (!bot || !program) return null;
    const session = bot.session?.terminal ?? null;
    const [open, late] = [queue.openOf(id), cause === "change" ? queue.cancelledInDoubt(id) : []];
    reader.keepOnly(id, open.map((delivery) => delivery.id));
    if (!open.length && !late.length && !queue.hasWaiting(id)) return null;
    const readPlace = async (): Promise<Place> => {
      const uses = session && boxOf(session).uses;
      return { bot, program, terminal: await readTerminal(session), wasUsed: () => session !== null && boxOf(session).uses !== uses };
    };
    const place = await readPlace();
    const readAtMilliseconds = now();
    const errors: unknown[] = [];
    const keep = (error: unknown) => {
      errors.push(error);
      return null;
    };
    let isPresentUnknown = false;
    const times: (number | null)[] = [];
    for (const delivery of open.filter(({ state }) => cause === "change" || state !== "unconfirmed")) {
      times.push(await follow(place, delivery).catch((error: unknown) => {
        isPresentUnknown ||= delivery.session === bot.session?.id;
        return keep(error);
      }));
    }
    for (const delivery of late) await findLate(place, delivery).catch(keep);
    const next = isPresentUnknown || times.some((time) => time !== null) ? null : await send(now() - readAtMilliseconds > freshFor ? await readPlace() : place);
    if (errors.length) throw errors[0];
    return earliest([...times, next].filter((time) => time !== null));
  }

  const isAskedAgain = ({ asked }: Work) => asked !== null && !isStopped;
  const look = (id: number) => ask(id, "change");

  async function tryStep(id: number, work: Work, cause: Cause): Promise<{ readonly at: number | null; readonly cause: Cause }> {
    try {
      const at = await step(id, cause);
      work.errorsInRow = 0;
      return { at, cause: "time" };
    } catch (error) {
      const wait = Math.min(afterError * 2 ** work.errorsInRow, longestAfterError);
      work.errorsInRow += 1;
      onError(id, error);
      return { at: now() + wait, cause };
    }
  }

  async function run(id: number, work: Work): Promise<void> {
    const cause = work.asked ?? "time";
    work.asked = null;
    const next = await tryStep(id, work, cause);
    if (isAskedAgain(work)) return run(id, work);
    work.running = null;
    if (next.at !== null && !isStopped) work.cancel = after(Math.max(0, next.at - now()), () => ask(id, next.cause));
  }

  function ask(id: number, cause: Cause): void {
    if (isStopped) return;
    const work = works.get(id) ?? { asked: null, errorsInRow: 0, running: null, cancel: null };
    works.set(id, work);
    work.asked = work.asked === "change" ? "change" : cause;
    work.cancel?.();
    work.cancel = null;
    work.running ??= run(id, work);
  }

  return {
    look,
    lookAtAll: () => sessions.bots().forEach((id) => look(id)),
    stop: async () => {
      isStopped = true;
      works.forEach(({ cancel }) => cancel?.());
      await Promise.all([...works.values()].map(({ running }) => running));
    },
  };
}
