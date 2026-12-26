import type { EarlyOutcome, EarlyTry } from "./early-tries.ts";
import type { SentReminder } from "./own-reminders.ts";
import type { CardMessage } from "./works.ts";
import type { EndedRun } from "./bot-starts.ts";
import type { Work } from "./background.ts";
import type { UsageLimit } from "./conversations.ts";
import type { ImagesRefusal, NewImages, SentImage, ShownAttached } from "./images.ts";
import type { AcceptedWorks } from "./models.ts";
import type { Note } from "./notes.ts";
import type { QuoteRules, ShownQuote } from "./quotes.ts";
import type { AppOffReason } from "./sessions.ts";
import type { RoomLine } from "./room-turns.ts";
import type { SendReport } from "./terminals.ts";

export const reasonTexts = {
  blocked: "a question was open in the terminal",
  finished: "the program of the terminal ended",
  terminalNotFound: "the terminal wasn't found",
  machineNotFound: "the machine wasn't found",
  notIdle: "the agent wasn't idle",
  notWorking: "the turn had ended",
  imageNotCopied: "an image couldn't be copied for the bot. The disk may be full",
  noProof: "no proof that it arrived",
  markGone: "the conversation lost it",
  terminalEnded: "the terminal ended",
  stopped: "stopped",
  stoppedByUser: "stopped by the user",
  withoutEnd: "the turn has no end",
  modelError: "error of the model",
  tooManyFailures: "the model refused it three times",
  tooLongInDoubt: "The app gave up after 6 hours. It doesn't know if the error was temporary.",
  cancelledByUser: "cancelled by the user",
  cancelledByAuthor: "cancelled by its author",
  receivedInTurn: "the agent received it in the turn of another message, which ended without an answer",
  startTakenBack: "the bot that started the card lost the permission",
  sentAgain: "sent again by the user",
  gaveUp: "the user gave up",
  botArchived: "the user archived the bot",
  botRemoved: "bot removed",
  botRemovedInDoubt: "bot removed, the message may have arrived",
  roomRemoved: "the room was removed",
  leftRoom: "the bot left the room",
  joinedCall: "its message goes with another call of the room",
  notInRoom: "its message isn't in the room",
  waitEnded: "the message that it told about left the queue",
  notNeeded: "the turn that it continues doesn't need it anymore",
  pullRequestChanged: "the pull request changed since then",
  // Only while it waits. It tells the time that the app gave it from a click of "Try now", which leaves no reason.
  goesOnAfterCrash: "it goes on after a crash",
  passedTurn: "the bot passed",
  emptyAnswer: "the bot ended its turn without an answer",
  answerRefused: "the room didn't accept its answer",
  restored: "restored from a copy, may have been sent",
  restoredInDoubt: "restored from a copy",
} as const satisfies Record<Extract<SendReport, { readonly kind: "refused" }>["reason"], string> & Readonly<Record<string, string>>;

export type ReasonKind = keyof typeof reasonTexts;

// The user stopped the turn, in the terminal or on the page.
export const stopTexts = [reasonTexts.stopped, reasonTexts.stoppedByUser] as const;

export type Retries = {
  readonly tries: number;
  readonly nextAtMilliseconds: number | null;
  readonly permanentFailures: number;
  readonly unknownSinceMilliseconds: number | null;
};

export const deliveryStates = ["waiting", "sending", "arrived", "unconfirmed", "finished", "failed", "interrupted", "cancelled"] as const;

export type DeliveryState = (typeof deliveryStates)[number];

export type Author = { readonly kind: "user" | "app" } | { readonly kind: "bot"; readonly bot: number };

export type Mark = {
  readonly text: string;
  readonly kind: "message" | "goOn";
  readonly sendingAtMilliseconds: number;
  readonly arrivedAtMilliseconds: number | null;
};

export type Reason = { readonly kind: ReasonKind; readonly detail: string | null };

// The question that the agent opened at this refusal. `closing` is saved before the app closes its terminal, and `left` says that the question stays.
export type LimitQuestion = { readonly session: number; readonly state: "closing" | "left" };

// `next` says what decides the next try: the hour of the limit, a click or an earlier try, or the limit that ended for the whole agent.
export type SavedLimit = UsageLimit & { readonly sinceMilliseconds: number; readonly refusedAtMilliseconds: number; readonly next: "hour" | "now" | "ended"; readonly question: LimitQuestion | null };

// What the bots of one agent share: they use the same account. `woke` is when the last of them went on.
export type AgentLimit = {
  readonly sinceMilliseconds: number | null;
  readonly untilMilliseconds: number | null;
  readonly overAtMilliseconds: number | null;
  readonly wokeAtMilliseconds: number | null;
};

export type Delivery = {
  readonly id: number;
  readonly room: number | null;
  readonly author: Author;
  readonly state: DeliveryState;
  readonly session: number | null;
  readonly marks: readonly Mark[];
  readonly reason: Reason | null;
  readonly arrivedAtMilliseconds: number | null;
  readonly endedAtMilliseconds: number | null;
  readonly retries: Retries;
  readonly limit: SavedLimit | null;
  // It continues a turn that a crash cut, so what waited goes after it.
  readonly goesFirst?: true;
  // Only while it waits: it was already sent, into an open turn.
  readonly early?: EarlyTry;
};

// Without an outcome, the try stays open.
export type EarlyStep = { readonly delivery: Delivery; readonly outcome: EarlyOutcome | null };

export type ChooseEarly = (line: Line) => { readonly delivery: Delivery; readonly joined: Delivery } | null;

export type DecideEarly = (delivery: Delivery, joined: Delivery, nowMilliseconds: number) => EarlyStep | null;

export const isWaitingAtLimit = ({ state, limit, retries }: Delivery): boolean => state === "arrived" && limit !== null && retries.nextAtMilliseconds !== null;

// The user asked for one more try of a message that had arrived. The mark of the try in doubt can still appear.
export const isTryAskedFor = ({ state, marks, retries }: Delivery): boolean => state === "arrived" && retries.nextAtMilliseconds !== null && marks.at(-1)?.arrivedAtMilliseconds === null;

// With `later`, the limit stopped a turn that the bot began by itself. The delivery is then the one that left these works, in the form of one that waits at that limit.
export type AtLimit = { readonly bot: number; readonly delivery: Delivery; readonly isHeld: boolean; readonly later?: { readonly works: readonly string[] } };

export type Notice = {
  readonly bot: number;
  readonly delivery: number;
  readonly kind: "unconfirmed" | "failed" | "interrupted" | "cancelled" | "thirdTry" | "arrivedLate";
  readonly reason: Reason | null;
  // The message had arrived, and only the text to go on was in doubt.
  readonly isOfLaterTry?: boolean;
};

export type Change = {
  readonly delivery: Delivery;
  readonly answer: string | null;
  readonly works?: readonly Work[];
  readonly holds: "stopped" | "unconfirmed message" | null;
  readonly sendsAgain: boolean;
  readonly triesAgain?: boolean;
  readonly arrivedLate: boolean;
  readonly notice: Notice | null;
};

export type Resent = { readonly kind: "called" | "joinedWaitingCall"; readonly delivery: number } | { readonly kind: "notMember" };

export type SavedChange = Change & { readonly resent: Resent | null; readonly freed: readonly number[] };

export type Held = "stopped" | "typed text" | "unconfirmed message";

export type PairHold = { readonly heldAtMilliseconds: number; readonly releasedAtMilliseconds: number | null };

export type Pair = { readonly sentAtMilliseconds: readonly number[]; readonly hold: PairHold | null };

// A change that waits takes the end of a turn before the next message. From its first step on, nothing is sent.
export type LineModelChange = { readonly kind: "waiting"; readonly accepts: AcceptedWorks; readonly askedAtMilliseconds: number } | { readonly kind: "changing" };

export type Line = {
  readonly isPaused: boolean;
  readonly isBotOn: boolean;
  readonly session: { readonly id: number; readonly held: Held | null } | null;
  readonly open: Delivery | null;
  readonly waiting: readonly Delivery[];
  readonly lastTurns: readonly { readonly hasFailed: boolean; readonly endedAtMilliseconds: number }[];
  readonly wentOnAtMilliseconds: number | null;
  readonly pairs: ReadonlyMap<number, Pair>;
  readonly rooms: readonly RoomLine[];
  readonly countingSinceMilliseconds: number | null;
  readonly limit: AgentLimit | null;
  readonly wasHeldByLimit: boolean;
  readonly modelChange: LineModelChange | null;
};

export type Choice = { readonly claimed: Change | null; readonly holdsPairsWith: readonly number[]; readonly passes: readonly number[]; readonly startsCount: boolean; readonly releasesBox?: true };

// With a problem, nothing may be typed, and the message has to go back to the queue.
export type Letter = { readonly delivery: Delivery; readonly message: number; readonly text: string; readonly problem?: { readonly reason: "imageNotCopied"; readonly error: unknown } };

export type StartEnd = { readonly key: string; readonly isRemoved: boolean; readonly bot: string; readonly state: string; readonly reason: string | null; readonly waitsFor: string | null; readonly goesOnAfter: string | null; readonly endedRuns: readonly EndedRun[] };

export type Decide = (delivery: Delivery, nowMilliseconds: number) => Change | null;

export type NotesRules = {
  readonly mostRead: number;
  readonly partOf: (notes: readonly Note[], total: number, folder: string) => string;
};

export type NamedCard = { readonly number: number; readonly title: string };

export type CardsRules = {
  readonly namedIn: (texts: readonly string[], cardPrefix: string) => readonly number[];
  readonly partOf: (cards: readonly NamedCard[], cardPrefix: string) => string;
};

export type DeliveryRules = QuoteRules & {
  readonly imagesPartOf: (images: readonly SentImage[]) => string;
  readonly cancelledByAuthor: Decide;
  readonly cancelledByUser: Decide;
  readonly startTakenBack: Decide;
  readonly botArchived: Decide;
  readonly textOfArchived: (bot: string, messages: readonly number[]) => string;
  readonly botRemoved: Decide;
  readonly sendDoubted: Decide;
  readonly waitEnded: Decide;
  readonly notNeeded: Decide;
  readonly pullRequestChanged: Decide;
  readonly textOfNotice: (notice: Notice, message: number, to: string) => string;
  readonly textOfStartEnd: (end: StartEnd, folder: string) => string;
  readonly textOfOff: (name: string, reason: AppOffReason) => string;
  readonly textOfStop: (name: string, author: string) => string;
  readonly textToSend: (text: string, header: { readonly mark: string; readonly from: string; readonly quote?: string | null; readonly images?: string | null }) => string;
  readonly textToGoOn: (mark: string) => string;
  readonly notes: NotesRules;
  readonly cards: CardsRules;
  readonly instructionsPartOf: (folder: string) => string;
  readonly commandPartOf: (text: string) => string;
  readonly withPart: (text: string, part: string) => string | null;
  readonly pairWindowMilliseconds: number;
  readonly longestWaitMilliseconds: number;
  readonly goOnSpaceMilliseconds: number;
  readonly endsLimit: (finished: Delivery, limit: AgentLimit, nowMilliseconds: number) => boolean;
  readonly limitEnded: Decide;
  // What the end or the next try of a turn does to the message that entered it.
  readonly early: { readonly afterJoined: (delivery: Delivery, joined: Delivery, isInConversation: boolean, nowMilliseconds: number) => EarlyStep | null };
};

export type Sent = {
  readonly mark: string;
  readonly kind: Mark["kind"];
  readonly text: string;
  readonly author: { readonly kind: "user" | "app" } | { readonly kind: "bot"; readonly bot: number; readonly name: string };
  readonly delivery: number;
  readonly message: number;
  readonly room: { readonly id: number; readonly name: string } | null;
  readonly state: DeliveryState;
  readonly parts: string | null;
  readonly reminder?: SentReminder;
  readonly ofCard?: CardMessage;
  // When the user cancelled the wait for a limit.
  readonly waitCancelledAtMilliseconds?: number;
};

type SentTo = Pick<Sent, "delivery" | "state" | "waitCancelledAtMilliseconds"> & { readonly bot: number; readonly name: string; readonly reason: string | null };

export type SentByBot = { readonly message: number; readonly text: string; readonly atMilliseconds: number; readonly to: readonly SentTo[] };

// From a time, included, or after a message. `before` isn't included.
export type SentStretch = { readonly since: { readonly atMilliseconds: number } | { readonly message: number }; readonly beforeMilliseconds: number | null };

export type UserMessage = NewImages & { readonly request?: string; readonly project: number; readonly to: readonly number[]; readonly text: string; readonly quoted?: number | null };

// A message that this bot received, its answer, or one that the bot sent.
export type Target = { readonly delivery: number; readonly what: "message" | "answer" } | { readonly message: number };

// What the database knows about where a text is in a conversation. What a bot sent has no mark.
export type SavedPlace = { readonly atMilliseconds: number; readonly mark: string | null; readonly answer: SavedAnswer | null };

export type SavedAnswer = { readonly message: number; readonly text: string; readonly sentAtMilliseconds: number; readonly savedAtMilliseconds: number };

export type Listed = ShownAttached & {
  readonly delivery: Delivery;
  readonly message: number;
  readonly authorName: string | null;
  readonly roomName: string | null;
  readonly text: string;
  readonly createdAtMilliseconds: number;
  readonly cardOfOpenRun: number | null;
  readonly reminder?: SentReminder;
  readonly ofCard?: CardMessage;
};

export type Paused = { readonly sinceMilliseconds: number; readonly because: "user" | "firstStart"; readonly willGoOut: number };

export type LongWait = { readonly delivery: number; readonly message: number; readonly author: number | null; readonly sinceMilliseconds: number | null; readonly isTold: boolean };

export type LongWaitChanges = {
  readonly since: readonly { readonly delivery: number; readonly sinceMilliseconds: number | null }[];
  readonly notices: readonly { readonly bot: number; readonly deliveries: readonly number[]; readonly text: string }[];
};

export interface QueueStore {
  // A card started by a bot that lost the permission while its message was being sent, when the message is in the queue again. Says if there was one.
  giveUpLostStarts(nowMilliseconds: number): boolean;
  // Of these marks, the ones of messages that began to be sent to this bot after the one of `mark`. When the order isn't known, the mark counts as later.
  laterMarks(bot: number, mark: string, marks: readonly string[]): readonly string[];
  sentWith(bot: number, marks: readonly string[]): readonly Sent[];
  // Outside the rooms, in the order in which they were saved. Without what it sent while it was in another conversation.
  sentBy(bot: number, conversation: string, stretch: SentStretch): readonly SentByBot[];
  // Of these messages, the ones that this bot sent outside the rooms.
  sentStates(bot: number, messages: readonly number[]): readonly Pick<SentByBot, "message" | "to">[];
  lastMessage(): number;
  // The last one that this bot wrote before a time, or 0.
  lastMessageBefore(bot: number, atMilliseconds: number): number;
  placeOf(bot: number, target: Target): SavedPlace | null;
  answersOf(bot: number, between: { readonly from: number; readonly to: number }): readonly SavedAnswer[];
  quotesOf(messages: readonly number[]): ReadonlyMap<number, ShownQuote>;
  imagesOf(messages: readonly number[]): ReadonlyMap<number, ShownAttached>;
  openOf(bot: number): readonly Delivery[];
  cancelledInDoubt(bot: number): readonly Delivery[];
  hasWaiting(bot: number): boolean;
  hasWaitingModel(bot: number): boolean;
  claim(bot: number, choose: (line: Line) => Choice, nowMilliseconds: number, instructions?: string | null): Letter | null;
  // With `decideEarly`, the message that was sent into this turn changes in the same transaction, by the same reading.
  change(delivery: number, decide: Decide, nowMilliseconds: number, decideEarly?: DecideEarly): SavedChange | null;
  // The user chose, for the project of this bot, that a message goes at once while the bot works.
  sendsDuringWork(bot: number): boolean;
  // The delivery whose turn the next message would enter. Null when no message can, whatever the terminal shows.
  canGoEarly(bot: number, choose: ChooseEarly, longest: number, nowMilliseconds: number): Delivery | null;
  // Saves the try before anything is typed. Null when the message can't go now, or when its whole text is longer than `longest`.
  openEarly(bot: number, mark: string, choose: ChooseEarly, nowMilliseconds: number, instructions?: string | null, longest?: number): Letter | null;
  changeEarly(bot: number, decide: DecideEarly, nowMilliseconds: number): EarlyStep | null;
  isEarlyClosed(bot: number): boolean;
  busy(): readonly number[];
  limits(): ReadonlyMap<string, AgentLimit>;
  // `isHeld` says that something else needs the user first: the box of that session, or another delivery that didn't end.
  // A bot has one at most: a delivery that didn't end comes before a turn that the bot began by itself.
  atLimit(): readonly AtLimit[];
  changeLater(bot: number, decide: (delivery: Delivery) => Delivery | null): void;
  askToClose(bot: number, choose: (line: Line) => Change | null, nowMilliseconds: number): boolean;
  // The bot of a call is still in its room.
  canGoOn(delivery: number): boolean;
  botOf(delivery: number): number | null;
  waitingAfter(delivery: number): readonly { readonly delivery: number; readonly bot: number; readonly isFromUser: boolean }[];
  line(bot: number, nowMilliseconds: number): Line;
  longWaits(bot: number): readonly LongWait[];
  saveLongWaits(changes: LongWaitChanges, nowMilliseconds: number): void;
  listed(bot: number, most: number): readonly Listed[];
  waitingOf(message: number): readonly { readonly delivery: number; readonly bot: number; readonly name: string }[];
  saveUserMessage(message: UserMessage, nowMilliseconds: number): { readonly kind: "saved"; readonly message: number } | { readonly kind: "botNotFound" | "botArchived" | "quoteNotFound" | "requestReused" } | ImagesRefusal;
  isArchived(bot: number): boolean;
  paused(): Paused | null;
  pause(nowMilliseconds: number): void;
  endPause(nowMilliseconds: number): void;
  goOn(bot: number, lastFailureAtMilliseconds: number): void;
  emptyBox(session: number): void;
  // The next message went out, so the turns that a Stop ended don't need the user anymore.
  settleStops(session: number): void;
  releasePair(bot: number, other: number, heldAtMilliseconds: number, nowMilliseconds: number): boolean;
}
