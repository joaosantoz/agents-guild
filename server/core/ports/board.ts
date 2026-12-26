import type { ConflictsOfCard } from "./card-conflicts.ts";
import type { EndedRun } from "./bot-starts.ts";
import type { OperatorChange } from "./bot-orders.ts";
import type { Author } from "./deliveries.ts";
import type { SavedCheck } from "./card-checks.ts";
import type { WaitedCard } from "./card-waits.ts";
import type { LastCheck } from "./check-runs.ts";
import type { BotStartView, SavedPermissions, StarterChange } from "./bot-starts.ts";
import type { OpenRun, RunEnd } from "./runs.ts";
import type { ListedUserMessage, NewRecord, RecordedApproval, RecordView, WaitingApproval } from "./user-approvals.ts";

export const places = ["backlog", "todo", "doing", "done"] as const;
export const priorities = ["urgent", "high", "medium", "low"] as const;
export const cardKinds = ["bug", "feature", "improvement", "task", "discovery", "tech-debt"] as const;
export const cardFields = ["created", "title", "details", "done_when", "place", "order", "fixed", "priority", "kind", "bot", "approval", "comment", "removed", "epic", "epic_removed", "run", "check", "check_run", "wait", "done_confirmation", "pull_request"] as const;
export const changeSources = ["change", "epic", "run", "check", "check_run", "wait", "done_confirmation", "pull_request"] as const;
export const pullRequestActions = ["opened", "returned", "approved", "merged"] as const;

export type Place = (typeof places)[number];
export type Priority = (typeof priorities)[number];
export type CardKind = (typeof cardKinds)[number];
export type CardField = (typeof cardFields)[number];

export type PullRequestAction = (typeof pullRequestActions)[number];

export type CardChange = {
  readonly source: (typeof changeSources)[number];
  readonly id: number;
  readonly author: Author;
  readonly field: CardField;
  readonly previous: string | null;
  readonly value: string | null;
  readonly reason: string | null;
  readonly createdAtMilliseconds: number;
  readonly runBot?: number;
  // The bot that started the run. The user isn't here.
  readonly startedBy?: number;
  // Only a line of a pull request has it: its link is `previous`, and what was done is `value`.
  readonly reviewer?: number;
};

export type PullRequestWrite = { readonly kind: "addAction"; readonly bot: number; readonly action: PullRequestAction; readonly link: string; readonly reviewer: number | null; readonly reason: string | null };

export type CardKey = { readonly project: number; readonly number: number };

export type CardTexts = { readonly title: string; readonly details: string; readonly doneWhen: string };

export type Card = CardKey & CardTexts & {
  readonly place: Place;
  readonly isFixed: boolean;
  readonly priority: Priority | null;
  readonly kind: CardKind | null;
  readonly bot: number | null;
  readonly createdBy: number | null;
  readonly ideaOf: number | null;
  readonly epic: number | null;
  readonly approval: { readonly author: Author; readonly createdAtMilliseconds: number; readonly changedSince: readonly CardChange[]; readonly recorded?: RecordedApproval } | null;
  // It isn't an approval until the user confirms it.
  readonly waitingApproval?: WaitingApproval;
  readonly version: number;
};

export type CardLine = Omit<Card, "details" | "doneWhen" | "approval" | "waitingApproval"> & { readonly approval: { readonly author: Author; readonly hasChangedSince: boolean } | null };

export type CardFilter = { readonly place?: Place; readonly isDone?: boolean; readonly numbers?: readonly number[]; readonly bot?: number; readonly isApproved?: boolean; readonly epic?: number | null };

export type Epic = { readonly id: number; readonly name: string; readonly cardCount: number; readonly doneCount: number };

export type Caller = { readonly kind: "user" } | { readonly kind: "bot"; readonly bot: number };

export type BoardCaller = { readonly kind: "user" } | { readonly kind: "bot"; readonly bot: number; readonly managesBoard: boolean };

export type BotPresence = "present" | "beingRemoved" | "archived" | "missing";

export type BoardView = {
  readonly caller: BoardCaller;
  readonly presenceOf: (bot: number) => BotPresence;
};

export type EpicsView = { readonly caller: BoardCaller; readonly epics: readonly Epic[] };

export type NewCardView = BoardView & EpicsView;

export type CardView = BoardView & {
  readonly card: Card;
  readonly column: (place: Place) => readonly Pick<Card, "number" | "isFixed">[];
  readonly run: OpenRun | null;
  readonly hasCheck: boolean;
};

export type NewCardChange = Pick<CardChange, "field" | "previous" | "value"> & { readonly reason?: string };

export type CardWrite = {
  readonly kind: "write";
  readonly card: Omit<Card, "approval" | "waitingApproval" | "version" | "epic" | keyof CardKey>;
  readonly approval: "kept" | "given" | "taken";
  readonly isRemoved: boolean;
  readonly order: readonly number[] | null;
  readonly changes: readonly NewCardChange[];
  readonly run: { readonly run: number; readonly end: RunEnd } | null;
  // The card goes back to where it was before a cancelled run.
  readonly isReturn: boolean;
  // What the last change records, or the recorded approval that it confirms.
  readonly record?: NewRecord;
  readonly confirms?: number;
};

export type NewCard = Omit<CardWrite["card"], "place" | "isFixed">;

export type LineKey = Pick<CardChange, "source" | "id">;

export type StartView = CardView & {
  readonly history: readonly CardChange[];
  readonly nameOf: (bot: number) => string;
  readonly cardPrefix: string;
  readonly nextRun: number;
  readonly check: SavedCheck | null;
  readonly botFolder: string | null;
  readonly lastCheck: LastCheck | null;
  readonly waitsFor: readonly WaitedCard[];
  // The newest first.
  readonly endedRuns: readonly EndedRun[];
};

export type RunStart = { readonly kind: "startRun"; readonly write: CardWrite; readonly bot: number; readonly check: number | null; readonly text: string; readonly waits: boolean };

export type CancelView = CardView & { readonly left: { readonly place: Place; readonly before: number | null; readonly wasFixed: boolean } };

export type CardCreation = { readonly kind: "create"; readonly card: NewCard; readonly epic: number | null };

export type EpicName = { readonly name: string; readonly sameAs: string };

export type EpicWrite =
  | (EpicName & { readonly kind: "createEpic" })
  | (EpicName & { readonly kind: "renameEpic"; readonly epic: number })
  | { readonly kind: "removeEpic"; readonly epic: number };

export type CardEpicWrite = { readonly kind: "putInEpic"; readonly epic: number | null };

type Refused = { readonly kind: string };

export type DecideCard<Refusal extends Refused> = (view: CardView) => CardWrite | Refusal;

export type MissingCard = { readonly kind: "callerNotFound" | "cardNotFound" };

export type BoardPlace = {
  readonly bot: number;
  readonly project: number;
  readonly cardPrefix: string;
  readonly bots: readonly { readonly id: number; readonly name: string; readonly isRemoved: boolean; readonly isArchived: boolean }[];
};

export interface BoardStore {
  placeOf(session: number): BoardPlace | null;
  cards(project: number, filter: CardFilter): readonly CardLine[];
  card(key: CardKey): Card | null;
  history(key: CardKey): readonly CardChange[];
  check(key: CardKey): SavedCheck | null;
  create<Refusal extends Refused>(project: number, caller: Caller, decide: (view: NewCardView) => CardCreation | Refusal, nowMilliseconds: number): { readonly kind: "created"; readonly card: Card } | { readonly kind: "projectNotFound" | "callerNotFound" } | Refusal;
  change<Refusal extends Refused>(key: CardKey, caller: Caller, decide: DecideCard<Refusal>, nowMilliseconds: number): { readonly kind: "changed"; readonly card: Card | null } | MissingCard | Refusal;
  recordApproval<Refusal extends Refused>(key: CardKey, bot: number, message: number, decide: (view: RecordView) => CardWrite | Refusal, nowMilliseconds: number): { readonly kind: "changed"; readonly card: Card | null } | MissingCard | Refusal;
  // What the user wrote to the bot of this session, or in one of its rooms.
  messagesOfUser(session: number, room: string | null, limit: number): readonly ListedUserMessage[] | "notMember" | null;
  comment(key: CardKey, caller: Caller, text: string, nowMilliseconds: number): { readonly kind: "commented" } | MissingCard;
  readonly conflictsOf: ConflictsOfCard;
  tellPullRequest<Refusal extends Refused>(key: CardKey, bot: number, decide: (history: readonly CardChange[]) => PullRequestWrite | Refusal, nowMilliseconds: number): { readonly kind: "told" } | MissingCard | Refusal;
  // What a start would decide now. It writes nothing and opens no transaction.
  previewStart<Decision>(key: CardKey, decide: (view: StartView) => Decision): Decision | { readonly kind: "cardNotFound" };
  startRun<Refusal extends Refused>(key: CardKey, request: string, decide: (view: StartView) => RunStart | Refusal, nowMilliseconds: number): { readonly kind: "started"; readonly run: number; readonly bot: number; readonly card: Card | null } | { readonly kind: "cardNotFound" | "requestReused" } | Refusal;
  startRunAsBot<Refusal extends Refused>(key: CardKey, starter: number, decide: (view: BotStartView) => RunStart | Refusal, nowMilliseconds: number): { readonly kind: "started"; readonly run: number; readonly bot: number; readonly waits: boolean; readonly card: Card | null } | { readonly kind: "cardNotFound" } | { readonly kind: "callerNotFound" } | Refusal;
  cancelRun(key: CardKey, run: number, nowMilliseconds: number): { readonly kind: "cancelled"; readonly card: Card | null } | { readonly kind: "cardNotFound" | "runNotFound" | "runNotWaiting" };
  epics(project: number): readonly Epic[];
  changeEpic<Refusal extends Refused>(project: number, caller: Caller, decide: (view: EpicsView) => EpicWrite | Refusal, nowMilliseconds: number): { readonly kind: "epicChanged"; readonly epic: Epic | null } | { readonly kind: "projectNotFound" | "callerNotFound" } | Refusal;
  putInEpic<Refusal extends Refused>(key: CardKey, caller: Caller, decide: (view: EpicsView & { readonly card: Card }) => CardEpicWrite | Refusal, nowMilliseconds: number): { readonly kind: "changed"; readonly card: Card | null } | MissingCard | Refusal;
  managers(project: number): readonly number[];
  permissions(bot: number): SavedPermissions | null;
  // Taking the permission back cancels what the bot started and still waits, and says how many.
  setStarter(bot: number, isStarter: boolean, nowMilliseconds: number): StarterChange;
  // The permission to start and stop other bots.
  setOperator(bot: number, isOperator: boolean, nowMilliseconds: number): OperatorChange;
  setOrganizer(bot: number, isOrganizer: boolean, nowMilliseconds: number): OperatorChange;
  // Taking it back cancels the changes of model of that bot that didn't close a terminal yet.
  setModelChanger(bot: number, isModelChanger: boolean, nowMilliseconds: number): OperatorChange;
  setRecorder(bot: number, isRecorder: boolean, nowMilliseconds: number): OperatorChange;
  setManager(bot: number, isManager: boolean, nowMilliseconds: number): "changed" | "notFound";
}
