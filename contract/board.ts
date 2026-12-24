export const cardPlaces = ["backlog", "todo", "doing", "done"] as const;
export const cardPriorities = ["urgent", "high", "medium", "low"] as const;
export const cardTypes = ["bug", "feature", "improvement", "task", "discovery", "tech-debt"] as const;

export type CardPlace = (typeof cardPlaces)[number];
export type CardPriority = (typeof cardPriorities)[number];
export type CardType = (typeof cardTypes)[number];

type Changing = { readonly card: string; readonly version: number };

export type BoardAction =
  | { readonly kind: "listCards"; readonly place: CardPlace | null; readonly bot: string | null; readonly isApproved: boolean | null; readonly isNewestFirst: boolean }
  | { readonly kind: "showCard"; readonly card: string }
  | { readonly kind: "createCard"; readonly title: string; readonly details: string; readonly doneWhen: string; readonly priority: CardPriority | null; readonly type: CardType | null; readonly bot: string | null; readonly ideaOf: string | null }
  | (Changing & { readonly kind: "editCard"; readonly title?: string; readonly details?: string; readonly doneWhen?: string; readonly priority?: CardPriority | null; readonly type?: CardType | null })
  | (Changing & { readonly kind: "moveCard"; readonly place: CardPlace; readonly before: string | null })
  | (Changing & { readonly kind: "orderCard"; readonly before: string | null })
  | (Changing & { readonly kind: "assignCard"; readonly bot: string | null })
  | (Changing & { readonly kind: "approveCard"; readonly reason: string })
  | (Changing & { readonly kind: "unapproveCard"; readonly reason: string })
  | { readonly kind: "commentCard"; readonly card: string; readonly text: string };

export type CommandCardLine = {
  readonly key: string;
  readonly version: number;
  readonly title: string;
  readonly place: CardPlace;
  readonly bot: string | null;
  readonly priority: CardPriority | null;
  readonly type: CardType | null;
  readonly approval: "none" | "approved" | "changedSince";
};

export type CommandCardChange = {
  readonly author: string;
  readonly field: string;
  readonly previous: string | null;
  readonly value: string | null;
  readonly reason: string | null;
  readonly createdAtMilliseconds: number;
};

export type CommandCard = Omit<CommandCardLine, "approval"> & {
  readonly details: string;
  readonly doneWhen: string;
  readonly isFixed: boolean;
  readonly createdBy: string;
  readonly ideaOf: string;
  readonly approval: { readonly author: string; readonly createdAtMilliseconds: number; readonly changedSince: readonly CommandCardChange[] } | null;
  readonly history: readonly CommandCardChange[];
};

export type BoardAnswer =
  | { readonly kind: "cards"; readonly cards: readonly CommandCardLine[]; readonly leftOut: number }
  | { readonly kind: "card"; readonly card: CommandCard }
  | { readonly kind: "cardSaved"; readonly change: "created" | "changed" | "unchanged"; readonly key: string; readonly version: number }
  | { readonly kind: "commented"; readonly key: string }
  | { readonly kind: "stale"; readonly card: CommandCard };
