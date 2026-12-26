import type { CardWork, LineWork } from "./work.ts";

export const cardPlaces = ["backlog", "todo", "doing", "done"] as const;
export const cardPriorities = ["urgent", "high", "medium", "low"] as const;
export const cardTypes = ["bug", "feature", "improvement", "task", "discovery", "tech-debt"] as const;

export type CardPlace = (typeof cardPlaces)[number];
export type CardPriority = (typeof cardPriorities)[number];
export type CardType = (typeof cardTypes)[number];

export const pullRequestActions = ["opened", "returned", "approved", "merged"] as const;
export type PullRequestAction = (typeof pullRequestActions)[number];

type Changing = { readonly card: string; readonly version: number };

export type BoardAction =
  | { readonly kind: "listCards"; readonly place: CardPlace | null; readonly bot: string | null; readonly isApproved: boolean | null; readonly isNewestFirst: boolean; readonly epic?: string | null }
  | { readonly kind: "showCard"; readonly card: string }
  | { readonly kind: "createCard"; readonly title: string; readonly details: string; readonly doneWhen: string; readonly priority: CardPriority | null; readonly type: CardType | null; readonly bot: string | null; readonly ideaOf: string | null; readonly epic?: string }
  | (Changing & { readonly kind: "editCard"; readonly title?: string; readonly details?: string; readonly doneWhen?: string; readonly priority?: CardPriority | null; readonly type?: CardType | null })
  | (Changing & { readonly kind: "moveCard"; readonly place: CardPlace; readonly before: string | null })
  | (Changing & { readonly kind: "orderCard"; readonly before: string | null })
  | (Changing & { readonly kind: "assignCard"; readonly bot: string | null })
  | (Changing & { readonly kind: "approveCard"; readonly reason: string })
  | (Changing & { readonly kind: "unapproveCard"; readonly reason: string })
  | (Changing & { readonly kind: "recordApproval"; readonly message: number })
  | { readonly kind: "commentCard"; readonly card: string; readonly text: string }
  | { readonly kind: "tellPullRequest"; readonly card: string; readonly action: PullRequestAction; readonly link: string; readonly reviewer: string | null; readonly reason: string | null }
  | { readonly kind: "listEpics" }
  | { readonly kind: "createEpic"; readonly name: string }
  | { readonly kind: "renameEpic"; readonly epic: string; readonly name: string }
  | { readonly kind: "removeEpic"; readonly epic: string; readonly isConfirmed: boolean }
  | { readonly kind: "putInEpic"; readonly card: string; readonly epic: string | null };

export type CommandEpic = { readonly name: string; readonly cardCount: number; readonly doneCount: number };

export type CommandCardLine = {
  readonly key: string;
  readonly version: number;
  readonly title: string;
  readonly place: CardPlace;
  readonly bot: string | null;
  readonly priority: CardPriority | null;
  readonly type: CardType | null;
  readonly epic: string | null;
  readonly approval: "none" | "approved" | "changedSince";
};

export type CommandCardChange = {
  readonly author: string;
  readonly field: string;
  readonly previous: string | null;
  readonly value: string | null;
  readonly reason: string | null;
  readonly createdAtMilliseconds: number;
  readonly startedBy?: string;
  readonly reviewer?: string;
};

export type CommandPullRequest = {
  readonly link: string;
  readonly number: number | null;
  readonly last: { readonly action: Exclude<PullRequestAction, "merged">; readonly bot: string };
  readonly waitsFor: { readonly step: "review" | "correction"; readonly bot: string | null } | { readonly step: "merge" };
};

export type CommandConflict = { readonly card: string; readonly bot: string; readonly files: readonly string[]; readonly more: number };

export type CommandRecordedApproval = { readonly recordedBy: string; readonly message: number; readonly writtenAtMilliseconds: number; readonly words: string; readonly question: { readonly author: string; readonly text: string } | null };

export type CommandCard = Omit<CommandCardLine, "approval"> & {
  readonly details: string;
  readonly doneWhen: string;
  readonly check: { readonly id: number; readonly command: string; readonly folder: string; readonly allowsWorktree: boolean } | null;
  readonly isFixed: boolean;
  readonly createdBy: string;
  readonly ideaOf: string;
  readonly approval: { readonly author: string; readonly createdAtMilliseconds: number; readonly changedSince: readonly CommandCardChange[]; readonly recorded?: CommandRecordedApproval } | null;
  readonly waitingApproval?: CommandRecordedApproval;
  readonly pullRequests?: readonly CommandPullRequest[];
  readonly conflicts?: readonly CommandConflict[];
  readonly history: readonly CommandCardChange[];
};

export type BoardAnswer =
  | { readonly kind: "cards"; readonly cards: readonly CommandCardLine[]; readonly leftOut: number }
  | { readonly kind: "card"; readonly card: CommandCard }
  | { readonly kind: "cardSaved"; readonly change: "created" | "changed" | "unchanged"; readonly key: string; readonly version: number }
  | { readonly kind: "approvalRecorded"; readonly key: string; readonly version: number; readonly waitsBecause: readonly ("cardChanged" | "noKey")[] }
  | { readonly kind: "commented"; readonly key: string }
  | { readonly kind: "pullRequestTold"; readonly key: string; readonly action: PullRequestAction; readonly link: string; readonly isChanged: boolean }
  | { readonly kind: "epics"; readonly epics: readonly CommandEpic[] }
  | { readonly kind: "epicSaved"; readonly change: "created" | "renamed" | "removed" | "unchanged"; readonly name: string }
  | { readonly kind: "cardInEpic"; readonly key: string; readonly epic: string | null; readonly isChanged: boolean }
  | { readonly kind: "stale"; readonly card: CommandCard };

export type CardField = "created" | "title" | "details" | "done_when" | "place" | "order" | "fixed" | "priority" | "kind" | "bot" | "approval" | "comment" | "removed" | "epic" | "epic_removed" | "run" | "check" | "check_run" | "wait" | "done_confirmation" | "pull_request";
export type CardChangeSource = "change" | "epic" | "run" | "check" | "check_run" | "wait" | "done_confirmation" | "pull_request";

export const closedQuestion = "question closed by the user";
export const startedAgain = "started again by the user";
export const botChangedWhileWaiting = "given to another bot while it waited for other cards";
export const approvalTakenWhileWaiting = "approval taken back while it waited for other cards";
export const leftBeforeCheck = "taken out of Doing by the user before its Check passed";

export type CardAuthor = { readonly kind: "user" | "app" } | { readonly kind: "bot"; readonly bot: number };

export type CardChangeView = {
  readonly source: CardChangeSource;
  readonly id: number;
  readonly author: CardAuthor;
  readonly field: CardField;
  readonly previous: string | null;
  readonly value: string | null;
  readonly reason: string | null;
  readonly createdAtMilliseconds: number;
  readonly runBot?: number;
  readonly startedBy?: number;
  // Only for a pull request: `value` is what was done, `previous` is the link and `reason` is why.
  readonly reviewer?: number;
};

export type PullRequestNotRead = "turnedOff" | "noToken" | "unsafeToken" | "wrongToken" | "tokenRefused" | "waitsForGithub" | "noAnswer" | "notFound";

// What the app read on GitHub. `notReadNow` says why the last look has nothing new.
export type PullRequestChecksView =
  | { readonly kind: "read"; readonly state: "none" | "running" | "passed" | "failed"; readonly failures: readonly { readonly name: string; readonly link: string | null }[]; readonly hasConflict: boolean; readonly commit: string; readonly readAtMilliseconds: number; readonly notReadNow: PullRequestNotRead | null }
  | { readonly kind: "notRead"; readonly because: PullRequestNotRead | null };

// It comes from what the bots said, and only `checks` from GitHub. Without a bot in `waitsFor`, nobody said who it is.
export type OpenPullRequestView = {
  readonly link: string;
  readonly number: number | null;
  readonly openedBy: number | null;
  readonly reviewer: number | null;
  readonly last: { readonly action: Exclude<PullRequestAction, "merged">; readonly bot: number; readonly createdAtMilliseconds: number };
  readonly waitsFor: { readonly step: "review" | "correction"; readonly bot: number | null } | { readonly step: "merge" };
  readonly checks: PullRequestChecksView;
};

type CardShared = {
  readonly project: number;
  readonly number: number;
  readonly title: string;
  readonly place: CardPlace;
  readonly isFixed: boolean;
  readonly priority: CardPriority | null;
  readonly kind: CardType | null;
  readonly bot: number | null;
  readonly createdBy: number | null;
  readonly ideaOf: number | null;
  readonly epic: number | null;
  readonly version: number;
};

export type CardLineView = CardShared & { readonly approval: { readonly author: CardAuthor; readonly hasChangedSince: boolean } | null; readonly work: LineWork | null };

// An approval that the user gave in a message, and that a bot recorded. The author of the approval is the user.
export type RecordedApprovalView = {
  readonly change: number;
  readonly recordedBy: number;
  readonly recordedAtMilliseconds: number;
  readonly message: number;
  // Without a room, the message is in the conversation of the bot that recorded it. `thread` is the first message of the thread.
  readonly room: number | null;
  readonly thread: number | null;
  readonly words: string;
  readonly writtenAtMilliseconds: number;
  readonly question: { readonly message: number; readonly author: CardAuthor; readonly text: string } | null;
};

export type CardDetailsView = CardShared & {
  readonly details: string;
  readonly doneWhen: string;
  readonly approval: { readonly author: CardAuthor; readonly createdAtMilliseconds: number; readonly changedSince: readonly CardChangeView[]; readonly recorded?: RecordedApprovalView } | null;
  // The user confirms it with `confirmApproval` and its `change`. Until then it isn't an approval.
  readonly waitingApproval?: RecordedApprovalView & { readonly waitsBecause: readonly ("cardChanged" | "noKey")[] };
};

export type EpicView = { readonly id: number; readonly name: string; readonly cardCount: number; readonly doneCount: number };

// The answer to a filter in Done: the newest cards that match, how many match in the whole column, and how many cards are there.
export type FilteredDoneAnswer = { readonly nowMilliseconds: number; readonly lines: readonly CardLineView[]; readonly matchCount: number; readonly doneCount: number };

export type BoardListAnswer = { readonly nowMilliseconds: number; readonly epics: readonly EpicView[]; readonly lines: readonly CardLineView[]; readonly doneCount: number; readonly managers: readonly number[] };
// `startsIfRemoved` and `startsIfConfirmed` say what starts at once after that click.
export type WaitedCardView = { readonly number: number; readonly title: string; readonly version: number; readonly startsIfRemoved: boolean } & (
  | { readonly state: "missing"; readonly place: CardPlace }
  | { readonly state: "toConfirm"; readonly doneBy: number; readonly startsIfConfirmed: readonly number[] }
  | { readonly state: "done" | "removed" });

// Files that would conflict in a merge with the work of another card that is being done now, by what is in commits. `card` is its number, and `more` counts the files that aren't in the list.
export type CardConflictView = { readonly card: number; readonly bot: number; readonly files: readonly string[]; readonly more: number; readonly sinceMilliseconds: number };

export type RemovedBot = { readonly id: number; readonly name: string };

export type CardAnswer = {
  readonly card: CardDetailsView;
  readonly history: readonly CardChangeView[];
  // Only when there is one that isn't merged.
  readonly pullRequests?: readonly OpenPullRequestView[];
  // Only while there is a conflict and both cards are being done.
  readonly conflicts?: readonly CardConflictView[];
  readonly work: CardWork | null;
  readonly waitsFor: readonly WaitedCardView[];
  // How many started cards wait for this one.
  readonly startedWaitingForIt: number;
  // The bots of this answer that were removed, once each. The present ones are in the state of the page.
  readonly removedBots?: readonly RemovedBot[];
  readonly nowMilliseconds: number;
};

export type ChangeWaitRequest = { readonly version: number; readonly card: number };
export type ConfirmDoneRequest = { readonly version: number };
export type ChangedCardAnswer = { readonly card: CardDetailsView | null };
export type StaleCardAnswer = { readonly error: { readonly code: "stale"; readonly message: string }; readonly card: CardDetailsView };

export type NewCardRequest = {
  readonly id: string;
  readonly title: string;
  readonly details: string;
  readonly doneWhen: string;
  readonly priority: CardPriority | null;
  readonly cardKind: CardType | null;
  readonly bot: number | null;
  readonly epic?: number | null;
};

export type NewEpicRequest = { readonly id: string; readonly name: string };
export type RenameEpicRequest = { readonly name: string };
export type EpicAnswer = { readonly epic: EpicView };
export type CardEpicRequest = { readonly epic: number | null };

export type NewCommentRequest = { readonly id: string; readonly text: string };

export type CardActionRequest = { readonly version: number } & (
  | { readonly action: "edit"; readonly title?: string; readonly details?: string; readonly doneWhen?: string; readonly priority?: CardPriority | null; readonly cardKind?: CardType | null }
  | { readonly action: "assign"; readonly bot: number | null }
  | { readonly action: "move"; readonly place: CardPlace; readonly before: number | null }
  | { readonly action: "fix"; readonly isFixed: boolean }
  | { readonly action: "approve" | "unapprove"; readonly reason?: string }
  | { readonly action: "confirmApproval"; readonly change: number }
  | { readonly action: "remove" }
);

export type ManagerRequest = { readonly project: number; readonly isManager: boolean };

export type CardLabel = {
  readonly key: string;
  readonly project: number;
  readonly number: number;
  readonly title: string;
  readonly place: CardPlace;
};

export type CardLabelsAnswer = { readonly labels: readonly CardLabel[] };

// What the user allows to a bot on the board.
// `waiting` starts end if the permission is taken back, and the `running` ones go on.
export type BotPermissionsAnswer = {
  readonly isManager: boolean;
  readonly isStarter: boolean;
  // It may start and stop the other bots of its project.
  readonly isOperator: boolean;
  // It may change the descriptions of the bots of its project.
  readonly isOrganizer: boolean;
  // It may change the model of the other bots of its project.
  readonly isModelChanger: boolean;
  // It may record on a card an approval that the user gave in a message.
  readonly isRecorder: boolean;
  // The last bot that it turned on or off, or null.
  readonly lastOrder: { readonly kind: "start" | "stop"; readonly on: { readonly bot: number; readonly name: string }; readonly atMilliseconds: number } | null;
  readonly starts: { readonly open: number; readonly mostOpen: number; readonly waiting: number; readonly running: number };
};

export type StarterChangedAnswer = { readonly cancelled: number; readonly goesOn: number };
