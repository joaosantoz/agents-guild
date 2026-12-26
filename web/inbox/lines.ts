import type { InboxLineView, InboxView } from "../../contract/inbox.ts";
import type { LastWords } from "../../contract/work.ts";
import { cardName } from "../conversation/of-card.ts";
import type { OpenPermission } from "../../contract/permission.ts";
import type { HeldBox, OpenDelivery } from "../../contract/queue.ts";
import type { RoomView } from "../../contract/rooms.ts";
import type { BotDoing, BotView, TeamView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import type { Target } from "../conversation/target.ts";
import { boxNotice, cancelText, heldDelivery, heldText, messagesText, sendAgainText, timeText } from "../team/queue-text.ts";
import { cancelDelivery, changeBot, closeOldTerminal, goOnAfterFailures, keepOff, releasePair, sayBoxIsEmpty, sendAgainAfterWarning, postTo, type Sent } from "../team/requests.ts";
import { alreadyAnswered, isClosedQuestion } from "../board/already-answered.ts";
import { lostText } from "../saving.ts";
import { cardEndText, goingOn } from "../limits/text.ts";
import { atText, momentText } from "../list/time.ts";
import { agentName } from "../usage/names.ts";
import { listedKeys } from "../board/wait-list.ts";
import { endedWaitText } from "../board/wait-text.ts";
import { noWordsText } from "../board/work.ts";
import { oneLine } from "../formatted/plain.ts";
import { askedText } from "../permissions/text.ts";
import { heldUpText, stoppedByOf, turnedOffBy } from "../team/bot-orders.ts";
import { botText, oldTerminalQuestion, type Tone } from "../team/text.ts";
import { asksUser } from "./waits.ts";
import { callAgainAfterWarning, closeCall, closeMessage, closeMessages, repeatAfterWarning } from "./requests.ts";

export const mostItems = 10;
const mostNames = 3;

export type Place = { readonly kind: "conversation"; readonly bot: number; readonly target: Target | null; readonly isToAnswer?: true } | { readonly kind: "card"; readonly project: number; readonly number: number; readonly isToAnswer?: true } | { readonly kind: "room"; readonly room: number; readonly thread?: number; readonly message: number } | { readonly kind: "terminal"; readonly address: string } | { readonly kind: "usage" };

export type Action = {
  readonly text: string;
  readonly label: string;
  readonly question: { readonly title: string; readonly warning: string | { readonly closes: string }; readonly text: string; readonly action: string } | null;
  readonly send: (ask: Ask) => Promise<Sent<null>>;
  // What a screen reader hears after it. Its line leaves then, and the focus goes to the next one.
  readonly done?: string;
};

export type Item = { readonly key: string; readonly text: string; readonly note: string; readonly actions: readonly Action[]; readonly place: Place | null; readonly placeText: string };

export type ShownLine = {
  readonly key: string;
  readonly bot: string;
  readonly state: string;
  readonly tone: Tone;
  readonly details: string;
  readonly text: string | null;
  readonly notes: readonly string[];
  readonly items: readonly Item[];
  readonly actions: readonly Action[];
  readonly place: Place | null;
  readonly placeText: string;
  // The bot whose question the Inbox can show whole in this line.
  readonly question?: number;
  // The card whose question is in the conversation of the bot.
  readonly asked?: { readonly bot: number; readonly project: number; readonly number: number };
  // What to do is long, so it takes the whole width, with the buttons below it.
  readonly isWide?: boolean;
  // Of a text that the bot didn't write to the user: only its first lines.
  readonly isStart?: boolean;
};

export type Known = { readonly team: TeamView; readonly rooms: readonly RoomView[]; readonly now: number; readonly askedBy?: (bot: number) => string | null };
type Line<Kind extends InboxLineView["kind"]> = Extract<InboxLineView, { readonly kind: Kind }>;
type Ended = Line<"failed">["failures"][number];
type Shown = Pick<ShownLine, "state" | "tone" | "text" | "notes" | "items" | "actions" | "place" | "placeText" | "question" | "asked" | "isWide" | "isStart">;

const twiceText = "The bot may have done part of the work already. If you send the message again, it may do that part twice.";
const plain = { text: null, notes: [], items: [], actions: [], place: null, placeText: "" } as const;
const conversationOf = (bot: number, target: Target | null = null) => ({ place: { kind: "conversation", bot, target }, placeText: "Conversation" }) as const;

const at = (address: string | null) => (address === null ? {} : ({ place: { kind: "terminal", address }, placeText: "Open terminal" } as const));
const simple = (text: string, label: string, send: Action["send"]): Action => ({ text, label, question: null, send });

// A room that was removed has no place to open.
function placeOfEnded({ room, thread, message }: Ended, { rooms }: Known): Pick<Item, "place" | "placeText"> {
  const own = rooms.find(({ id }) => id === room);
  return own && message !== null ? placeInRoom(own, { thread, message }) : { place: null, placeText: "" };
}

function placeInRoom(room: { readonly id: number; readonly name: string }, { thread, message }: { readonly thread?: number | undefined; readonly message: number }): { readonly place: Place; readonly placeText: string } {
  if (thread === undefined) return { place: { kind: "room", room: room.id, message }, placeText: `Open ${room.name}` };
  return { place: { kind: "room", room: room.id, thread, message }, placeText: "Open thread" };
}

const whereIn = (room: number, thread: number | undefined, known: Known): string => `${thread === undefined ? "" : "a thread of "}${roomName(room, known)}`;

// A text that the app wrote for a card is for the bot, so the user reads which card it is.
function wordsOf({ text, ofCard }: Pick<Ended, "text" | "ofCard">, { team }: Known): string {
  return ofCard ? cardName(ofCard, team.projects.find(({ id }) => id === ofCard.project)?.cardPrefix ?? "") : text;
}

export function endedItem(ended: Ended, bot: BotView, what: string, known: Known): Item {
  const { delivery, room, thread, reason } = ended;
  const text = wordsOf(ended, known);
  const place = room === null ? "" : ` in ${whereIn(room, thread, known)}`;
  const again = room === null ? { text: "Send again…", title: `Send this message to ${bot.name} again?`, action: "Send again", send: repeatAfterWarning } : { text: "Call again…", title: `Call ${bot.name} again${place}?`, action: "Call again", send: callAgainAfterWarning };
  return {
    key: `ended ${delivery}`,
    text,
    ...placeOfEnded(ended, known),
    note: `${what}${place}${reason ? `: ${reason}` : ""}`,
    actions: [
      { text: again.text, label: `${again.action}: ${text}`, question: { title: again.title, warning: twiceText, text, action: again.action }, send: (ask) => again.send(ask, delivery) },
      simple("Done", `Done with: ${text}`, (ask) => closeMessage(ask, delivery)),
    ],
  };
}

const cancelOf = (delivery: OpenDelivery, text: string, name: string, cardEnd = ""): readonly Action[] =>
  delivery.waysOut.includes("cancel") ? [{ text: "Cancel…", label: `Cancel: ${text}`, question: { title: `Cancel this message to ${name}?`, warning: `${cancelText(delivery)}${cardEnd}`, text, action: "Cancel message" }, send: (ask) => cancelDelivery(ask, delivery.id) }] : [];

function doubtItem(delivery: OpenDelivery, name: string, known: Known): Item {
  const { id, waysOut } = delivery;
  const text = wordsOf(delivery, known);
  return {
    key: `doubt ${id}`,
    text,
    place: null,
    placeText: "",
    note: "Not confirmed. The bot may have received it. Look at its terminal.",
    actions: [
      ...(waysOut.includes("sendAgain") ? [{ text: "Send again…", label: `Send again: ${text}`, question: { title: `Send this message to ${name} again?`, warning: sendAgainText(delivery), text, action: "Send again" }, send: (ask: Ask) => sendAgainAfterWarning(ask, id) }] : []),
      ...cancelOf(delivery, text, name),
    ],
  };
}

function limited(items: readonly Item[]): Pick<Shown, "items" | "notes"> {
  const hidden = items.length - mostItems;
  return { items: items.slice(0, mostItems), notes: hidden > 0 ? [`${messagesText(hidden)} more, shown as you close these.`] : [] };
}

const roomName = (room: number, { rooms }: Known): string => rooms.find(({ id }) => id === room)?.name ?? "a room";

function placeOfCall({ place }: Line<"asks">, bot: BotView, known: Known): { readonly state: string } & Pick<Shown, "place" | "placeText"> {
  if (place.kind === "chat") return { state: "Asks you", ...conversationOf(bot.id, { delivery: place.delivery, what: "answer" }) };
  if (place.kind === "room") return { state: `Asks you in ${whereIn(place.room, place.thread, known)}`, ...placeInRoom({ id: place.room, name: roomName(place.room, known) }, place) };
  return placeOnCard(place.number, bot, known);
}

function placeOnCard(number: number, bot: Pick<BotView, "project">, { team }: Known, stateOn = (card: string) => `Asks you on ${card}`): { readonly state: string } & Pick<Shown, "place" | "placeText"> {
  const prefix = team.projects.find(({ id }) => id === bot.project)?.cardPrefix;
  const card = `${prefix ? `${prefix}-` : ""}${number}`;
  return { state: stateOn(card), place: { kind: "card", project: bot.project, number }, placeText: `Open ${card}` };
}

function wordsText(words: LastWords | undefined): string {
  if (words?.kind !== "written") return noWordsText(words);
  return `Its last words: ${oneLine(words.text, { before: false, after: words.isCut })}${words.isCut ? "…" : ""}`;
}

async function sayAnswered(ask: Ask, { project }: BotView, { number, run, question }: Line<"needsUser">): Promise<Sent<null>> {
  const sent = await postTo(ask, `/api/board/${project}/cards/${number}/answer`, alreadyAnswered(run, question, () => crypto.randomUUID()), async () => null);
  if (sent.kind === "done" || isClosedQuestion(sent.refusal.code)) return { kind: "done", answer: null };
  return sent.refusal.code === "no_answer" ? { ...sent, refusal: { ...sent.refusal, message: lostText } } : sent;
}

function showNeedsUser(line: Line<"needsUser">, bot: BotView, known: Known): Shown {
  const { number, text, lastWords } = line;
  const { state } = placeOnCard(number, bot, known, text === null ? (card) => `Ended without a result on ${card}` : undefined);
  const actions = bot.state.kind === "off" ? [] : [{ ...simple("I already answered", `I already answered ${bot.name}`, (ask) => sayAnswered(ask, bot, line)), done: `${bot.name} goes on with ${prefixOf(bot, known)}-${number}.` }];
  return { ...plain, state, placeText: "Answer", actions, asked: { bot: bot.id, project: bot.project, number }, place: { kind: "card", project: bot.project, number, isToAnswer: true }, tone: "needsYou", text: text ?? wordsText(lastWords), isStart: text === null };
}

function showCheck({ kind, card: { number, title } }: Line<"checkFailed" | "checkNeedsUser">, bot: BotView, known: Known): Shown {
  const end = kind === "checkFailed" ? "failed" : "needs you";
  const { state, placeText } = placeOnCard(number, bot, known, (card) => `The Check of ${card} ${end}`);
  return { ...plain, state, placeText, place: { kind: "card", project: bot.project, number, isToAnswer: true }, tone: "error", text: title };
}

const prefixOf = (bot: BotView, { team }: Known): string => team.projects.find(({ id }) => id === bot.project)?.cardPrefix ?? "";

function showWaitedCards({ kind, card: { number, title }, cards }: Line<"waitedCardRemoved" | "confirmDone">, bot: BotView, known: Known): Shown {
  const prefix = prefixOf(bot, known);
  const keys = listedKeys(cards, prefix);
  const { state, placeText } = placeOnCard(number, bot, known, (card) => `${card} needs you`);
  const shown = { ...plain, placeText, place: { kind: "card", project: bot.project, number, isToAnswer: true } } as const;
  const isOne = cards.length === 1;
  if (kind === "waitedCardRemoved") return { ...shown, state, tone: "error", text: title, notes: [`It waits for ${keys}, which ${isOne ? "was" : "were"} removed.`] };
  return { ...shown, state: `Confirm that ${isOne ? `${keys} is` : `${cards.length} cards are`} done`, tone: "review", text: title, notes: [`${prefix}-${number} starts when you confirm ${isOne ? "it" : keys}.`] };
}

function showWaitEnded({ card: { number, title }, reason, owner }: Line<"waitEnded">, known: Known): Shown {
  return { ...plain, ...placeOnCard(number, owner, known, (card) => `${card} didn't start`), tone: "error", text: title, notes: [endedWaitText(reason, owner.name)] };
}

function showAsks(line: Line<"asks">, bot: BotView, known: Known): Shown {
  return {
    ...plain,
    ...placeOfCall(line, bot, known),
    tone: "needsYou",
    text: line.paragraph,
    notes: line.calls > 1 ? [`The last of ${line.calls} questions here.`] : [],
    actions: [simple("Done", `Done with the question of ${bot.name}`, (ask) => closeCall(ask, line.call))],
  };
}

function limitQuestionText(name: string, { untilMilliseconds: until, hasEnded }: NonNullable<Line<"question">["limit"]>, now: number): string {
  if (hasEnded) return `The limit ended${until === null ? "" : ` ${atText(until, now)}`}, but ${name} still has a question open about it. Answer in its terminal, and it goes on.`;
  return `Claude Code asks what to do${until === null ? "" : ` until ${momentText(until, now)}`}. Choose to wait there, and ${name} goes on by itself.`;
}

// The command is never here, only in the conversation. What only the terminal answers leads to it.
function showPermission(bot: BotView, open: OpenPermission, address: string): Shown {
  const place = open.answer.kind === "terminal" ? { place: { kind: "terminal", address }, placeText: "Open the terminal" } as const : { place: { kind: "conversation", bot: bot.id, target: null, isToAnswer: true }, placeText: "Read and answer" } as const;
  return { ...plain, state: "Needs you", tone: "needsYou", notes: [`${askedText(open)}.`], ...place };
}

function showQuestion({ address, isKnown, limit }: Line<"question">, bot: BotView, { now, askedBy }: Known): Shown {
  const { name, permissions: { open }, questions } = bot;
  if (limit && isKnown) return { ...plain, state: "Needs you", tone: "needsYou", notes: [limitQuestionText(name, limit, now)], place: { kind: "terminal", address }, placeText: "Open the terminal" };
  if (open && isKnown) return showPermission(bot, open, address);
  if (questions.open && isKnown) return { ...plain, state: "Asks you", tone: "needsYou", text: askedBy?.(bot.id) ?? null, place: { kind: "conversation", bot: bot.id, target: null, isToAnswer: true }, placeText: "Answer", question: bot.id };
  return { ...plain, state: "Question open", tone: "needsYou", notes: [isKnown ? "Answer in its terminal." : "The app can't see the terminals now, so this may be answered already."], ...at(address) };
}

// The user chooses in the conversation of the bot, and nothing turns it on before.
const choiceAfter: Readonly<Record<string, string>> = { "conversation not chosen": "Choose", "conversation not opened": "Choose again" };

function showOff({ waiting }: Line<"off">, bot: BotView): Shown {
  const { reason } = botText(bot, null);
  const turnOn = simple("Turn on", `Turn on ${bot.name}`, (ask) => changeBot(ask, bot.id, "start"));
  const by = stoppedByOf(bot);
  if (by) {
    const heldUp = waiting ? heldUpText(bot.name, waiting) : null;
    return { ...plain, state: turnedOffBy(by), tone: "review", text: by.reason, notes: heldUp ? [heldUp] : [], actions: [turnOn, simple("Keep it off", `Keep ${bot.name} off`, (ask) => keepOff(ask, bot.id, by.order))], ...conversationOf(bot.id) };
  }
  const choice = bot.state.kind === "off" && bot.state.reason !== null ? choiceAfter[bot.state.reason] : undefined;
  if (choice) return { ...plain, state: "Turned off by the app", tone: "error", notes: reason ? [reason] : [], ...conversationOf(bot.id), placeText: choice };
  const state = bot.state.kind === "off" && bot.state.reason === "stopped by a bot" ? "Turned off by another bot" : "Turned off by the app";
  return { ...plain, state, tone: "error", notes: reason ? [reason] : [], actions: [turnOn], ...conversationOf(bot.id) };
}

function showOldTerminal({ address, createdAtMilliseconds }: Line<"oldTerminal">, bot: BotView): Shown {
  return {
    ...plain,
    state: "Old terminal open",
    tone: "error",
    notes: [`This terminal is from before the copy was restored. While it is open, ${bot.name} can't turn on.`],
    actions: [{ text: "Close…", label: `Close the old terminal of ${bot.name}`, question: { ...oldTerminalQuestion(bot, address), warning: { closes: address } }, send: (ask) => closeOldTerminal(ask, bot.id, { address, createdAtMilliseconds }) }],
    ...at(address),
  };
}

function boxNotes(box: HeldBox | null, hasMessage: boolean, name: string): readonly string[] {
  if (!box) return [];
  return Object.values(hasMessage ? heldText(box.because, name) : boxNotice(box.because, name));
}

function showStopped({ inDoubt, interrupted, box, waiting }: Line<"stopped">, bot: BotView, known: Known): Shown {
  const open = known.team.queue.bots.find((queue) => queue.bot === bot.id)?.deliveries ?? [];
  const { items, notes } = limited([...open.filter(({ id }) => inDoubt.includes(id)).map((delivery) => doubtItem(delivery, bot.name, known)), ...interrupted.map((ended) => endedItem(ended, bot, "Interrupted", known))]);
  const held = box && heldDelivery(open);
  const heldWords = held ? wordsOf(held, known) : "";
  const prefix = known.team.projects.find(({ id }) => id === bot.project)?.cardPrefix ?? "";
  return {
    ...plain,
    text: heldWords || null,
    isWide: box !== null,
    state: inDoubt.length ? "Not confirmed" : "Stopped",
    tone: "error",
    items,
    notes: [...(waiting ? [`${messagesText(waiting)} ${waiting === 1 ? "waits" : "wait"} for this bot.`] : []), ...boxNotes(box, held !== null, bot.name), ...notes],
    actions: box ? [simple("The box is empty", `The box of ${bot.name} is empty`, (ask) => sayBoxIsEmpty(ask, bot.id, box)), ...(held ? cancelOf(held, heldWords, bot.name, cardEndText("cancel", held, prefix)) : [])] : [],
    ...at(bot.address),
  };
}

function showFailed({ failures, lastFailureAtMilliseconds }: Line<"failed">, bot: BotView, known: Known): Shown {
  const { items, notes } = limited(failures.map((ended) => endedItem(ended, bot, "Failed", known)));
  const all = failures.map(({ delivery }) => delivery);
  return {
    ...plain,
    state: failures.length === 1 ? "A message failed" : `${messagesText(failures.length)} failed`,
    tone: "error",
    items,
    notes: [...(lastFailureAtMilliseconds === null ? [] : ["The last two turns of this bot failed, so the messages of other bots wait."]), ...notes],
    actions: [
      ...(lastFailureAtMilliseconds === null ? [] : [simple("Go on", `Go on with ${bot.name}`, (ask) => goOnAfterFailures(ask, bot.id, lastFailureAtMilliseconds))]),
      ...(all.length > 1 ? [simple("Done with all", `Done with all the failed messages to ${bot.name}`, (ask) => closeMessages(ask, all))] : []),
    ],
    ...conversationOf(bot.id),
  };
}

function showPair({ other, sinceMilliseconds }: Line<"pair">, bot: BotView, { team }: Known): Shown {
  const name = team.bots.find(({ id }) => id === other)?.name ?? "another bot";
  return {
    ...plain,
    state: "Held by the app",
    tone: "review",
    notes: [`${bot.name} and ${name} wrote too many messages to each other. Write to one of them or press "Release", and they go on.`],
    actions: [simple("Release", `Release ${bot.name} and ${name}`, (ask) => releasePair(ask, bot.id, { other, heldAtMilliseconds: sinceMilliseconds }))],
    ...conversationOf(bot.id),
  };
}

function showWaits({ messages, why }: Line<"waits">, bot: BotView): Shown {
  return { ...plain, state: "Waits too long", tone: "review", notes: [`${messagesText(messages)} to this bot can't go out: ${why}.`], ...at(bot.address) };
}

const lastSteps: Readonly<Record<BotDoing, string>> = {
  thinking: "it was thinking",
  command: "it ran a command",
  reading: "it read a file",
  editing: "it edited a file",
  searching: "it searched in files",
  web: "it used the web",
  message: "it wrote to a bot",
  tool: "it used a tool",
};

function showSilent({ doing }: Line<"silent">, bot: BotView): Shown {
  const last = doing === null ? "" : ` The last thing that the app saw: ${lastSteps[doing]}.`;
  return { ...plain, state: "Works in silence", tone: "review", notes: [`Its conversation has nothing new for 20 minutes or more.${last} A long command is normal, and the app stops nothing.`], ...conversationOf(bot.id) };
}

function showLimit({ bots, nextTryAtMilliseconds: next }: Line<"limit">, { team, now }: Known): Shown {
  const names = team.bots.filter(({ id }) => bots.includes(id)).map(({ name }) => name);
  const more = names.length - mostNames;
  const listed = [names.slice(0, mostNames).join(", "), ...(more > 0 ? [`${more} more`] : [])].join(" and ");
  const when = next === null ? "" : ` Next: ${momentText(next, now)}.`;
  return {
    ...plain,
    state: "At its limit",
    tone: "limit",
    notes: [`It didn't say when the limit ends.${goingOn(team, bots) ? ` The app tries again by itself, at most every 15 minutes.${when}` : ""}`, `${names.length === 1 ? "1 bot waits" : `${names.length} bots wait`}: ${listed}.`],
    place: { kind: "usage" },
    placeText: "Usage",
  };
}

function shownOf(line: Exclude<InboxLineView, { readonly kind: "waitEnded" }>, bot: BotView, known: Known): Shown {
  switch (line.kind) {
    case "asks":
      return showAsks(line, bot, known);
    case "needsUser":
      return showNeedsUser(line, bot, known);
    case "checkFailed":
    case "checkNeedsUser":
      return showCheck(line, bot, known);
    case "waitedCardRemoved":
    case "confirmDone":
      return showWaitedCards(line, bot, known);
    case "question":
      return showQuestion(line, bot, known);
    case "off":
      return showOff(line, bot);
    case "oldTerminal":
      return showOldTerminal(line, bot);
    case "stopped":
      return showStopped(line, bot, known);
    case "failed":
      return showFailed(line, bot, known);
    case "pair":
      return showPair(line, bot, known);
    case "waits":
      return showWaits(line, bot);
    case "silent":
      return showSilent(line, bot);
    case "limit":
      return showLimit(line, known);
  }
}

export function keyOf(line: InboxLineView): string {
  if (line.kind === "pair") return `pair ${line.bot} ${line.other}`;
  if (line.kind === "limit") return `limit ${line.agent}`;
  if (line.kind === "needsUser") return `needsUser ${line.bot} ${line.number}`;
  if (line.kind === "checkFailed" || line.kind === "checkNeedsUser") return `check ${line.bot} ${line.card.number}`;
  if (line.kind === "waitedCardRemoved" || line.kind === "confirmDone" || line.kind === "waitEnded") return `${line.kind} ${line.bot} ${line.card.number}`;
  if (line.kind !== "asks") return `${line.kind} ${line.bot}`;
  const { place } = line;
  if (place.kind === "chat") return `asks ${line.bot} chat`;
  if (place.kind === "card") return `asks ${line.bot} card ${place.number}`;
  return `asks ${line.bot} room ${place.room}${place.thread === undefined ? "" : ` thread ${place.thread}`}`;
}

export function shownLines({ lines }: InboxView, known: Known): readonly ShownLine[] {
  const bots = new Map(known.team.bots.map((bot) => [bot.id, bot]));
  const projects = new Map(known.team.projects.map(({ id, name }) => [id, name]));
  return lines.flatMap((line) => {
    if (line.kind === "waitEnded") return [{ key: keyOf(line), bot: line.owner.name, details: `${projects.get(line.owner.project) ?? ""} · since ${timeText(line.sinceMilliseconds, known.now)}`, ...showWaitEnded(line, known) }];
    const bot = bots.get(line.bot);
    if (!bot) return [];
    return [{ key: keyOf(line), bot: line.kind === "limit" ? agentName(line.agent) : bot.name, details: `${line.kind === "limit" ? "" : `${projects.get(bot.project) ?? ""} · `}since ${timeText(line.sinceMilliseconds, known.now)}`, ...shownOf(line, bot, known) }];
  });
}

type Parts = { readonly waiting: readonly ShownLine[]; readonly toKnow: readonly ShownLine[] };

// What asks for nothing goes below what waits for the user.
export function partsOf({ lines }: InboxView, shown: readonly ShownLine[]): Parts {
  const asking = new Set(lines.filter(asksUser).map(keyOf));
  return { waiting: shown.filter(({ key }) => asking.has(key)), toKnow: shown.filter(({ key }) => !asking.has(key)) };
}

export function inboxNotices({ areQuestionsKnown, botsWithNameOfUser }: InboxView, { team }: Known): readonly string[] {
  const names = team.bots.filter(({ id }) => botsWithNameOfUser.includes(id)).map(({ name }) => name);
  return [
    ...(areQuestionsKnown ? [] : ["The app can't see the terminals now, so an open question may be missing here."]),
    ...names.map((name) => `The bot ${name} has your name, so no bot of its project can call you. Give it another name.`),
  ];
}

export const pageTitle = (count: number): string => (count ? `(${count}) agents-guild` : "agents-guild");

export const nothingWaits = "Nothing waits for you.";
export const unseenText = "A question in the answer to something you typed in a terminal isn't listed here.";
