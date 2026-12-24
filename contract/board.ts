export type BoardPlace = "backlog" | "todo" | "doing" | "done";
export type CardPriority = "urgent" | "high" | "medium" | "low";
export type CardKind = "bug" | "feature" | "improvement" | "task" | "discovery" | "tech-debt";
export type CardField = "created" | "title" | "details" | "done_when" | "place" | "order" | "fixed" | "priority" | "kind" | "bot" | "approval" | "comment" | "removed";

export type CardAuthor = { readonly kind: "user" | "app" } | { readonly kind: "bot"; readonly bot: number };

export type CardChangeView = {
  readonly id: number;
  readonly author: CardAuthor;
  readonly field: CardField;
  readonly previous: string | null;
  readonly value: string | null;
  readonly reason: string | null;
  readonly createdAtMilliseconds: number;
};

type CardShared = {
  readonly project: number;
  readonly number: number;
  readonly title: string;
  readonly place: BoardPlace;
  readonly isFixed: boolean;
  readonly priority: CardPriority | null;
  readonly kind: CardKind | null;
  readonly bot: number | null;
  readonly createdBy: number | null;
  readonly ideaOf: number | null;
  readonly version: number;
};

export type CardLineView = CardShared & { readonly approval: { readonly author: CardAuthor; readonly hasChangedSince: boolean } | null };

export type CardDetailsView = CardShared & {
  readonly details: string;
  readonly doneWhen: string;
  readonly approval: { readonly author: CardAuthor; readonly createdAtMilliseconds: number; readonly changedSince: readonly CardChangeView[] } | null;
};

export type BoardAnswer = { readonly lines: readonly CardLineView[]; readonly doneCount: number; readonly managers: readonly number[] };
export type CardAnswer = { readonly card: CardDetailsView; readonly history: readonly CardChangeView[] };
export type ChangedCardAnswer = { readonly card: CardDetailsView | null };
export type StaleCardAnswer = { readonly error: { readonly code: "stale"; readonly message: string }; readonly card: CardDetailsView };

export type NewCardRequest = {
  readonly id: string;
  readonly title: string;
  readonly details: string;
  readonly doneWhen: string;
  readonly priority: CardPriority | null;
  readonly cardKind: CardKind | null;
  readonly bot: number | null;
};

export type NewCommentRequest = { readonly id: string; readonly text: string };

export type CardActionRequest = { readonly version: number } & (
  | { readonly action: "edit"; readonly title?: string; readonly details?: string; readonly doneWhen?: string; readonly priority?: CardPriority | null; readonly cardKind?: CardKind | null }
  | { readonly action: "assign"; readonly bot: number | null }
  | { readonly action: "move"; readonly place: BoardPlace; readonly before: number | null }
  | { readonly action: "fix"; readonly isFixed: boolean }
  | { readonly action: "approve" | "unapprove"; readonly reason?: string }
  | { readonly action: "remove" }
);

export type ManagerRequest = { readonly project: number; readonly isManager: boolean };
