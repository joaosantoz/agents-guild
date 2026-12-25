import type { CardKind, Place, Priority } from "./board.ts";

// Every reference is the id of the file, and not one of the database. A date is in milliseconds.
export type FilePerson = { readonly kind: "user" } | { readonly kind: "bot"; readonly bot: string };
export type FileAuthor = FilePerson | { readonly kind: "app" };
export type FileField = "title" | "details" | "doneWhen" | "priority" | "type";

export type FileProject = {
  readonly id: string;
  readonly name: string;
  readonly cardPrefix: string;
  readonly lastCard: number;
  readonly categories: readonly { readonly name: string; readonly bots: readonly string[] }[];
};

export type FileBot = {
  readonly id: string;
  readonly project: string;
  readonly name: string;
  readonly agent: string;
  readonly folder: string;
  readonly description: string;
  readonly createdAt: number;
  readonly removedAt: number | null;
  readonly model: { readonly name: string; readonly effort: string } | null;
  readonly class: string | null;
  readonly color: string | null;
};

export type FileEpic = { readonly id: string; readonly project: string; readonly name: string; readonly createdAt: number };

export type FileChange = { readonly at: number; readonly author: FileAuthor } & (
  | { readonly kind: "created" | "ordered" }
  | { readonly kind: "comment"; readonly text: string }
  | { readonly kind: "approval"; readonly isApproved: boolean; readonly reason: string | null }
  | { readonly kind: "moved"; readonly from: Place | null; readonly to: Place }
  | { readonly kind: "assigned"; readonly from: string | null; readonly to: string | null }
  | { readonly kind: "edited"; readonly field: FileField; readonly from: string | null; readonly to: string | null }
);

export type FileRun = {
  readonly bot: string;
  readonly state: "open" | "done" | "notFinished" | "failed" | "interrupted" | "cancelled";
  readonly result: string | null;
  readonly reason: string | null;
  readonly startedAt: number;
  readonly endedAt: number | null;
};

export type FileCard = {
  readonly project: string;
  readonly number: number;
  readonly title: string;
  readonly details: string;
  readonly doneWhen: string;
  readonly column: Place;
  readonly priority: Priority | null;
  readonly type: CardKind | null;
  readonly bot: string | null;
  // Null is the user.
  readonly createdBy: string | null;
  readonly ideaOf: string | null;
  readonly epic: string | null;
  readonly waitsFor: readonly number[];
  readonly check: { readonly command: string; readonly folder: string; readonly allowsWorktree: boolean } | null;
  readonly history: readonly FileChange[];
  readonly runs: readonly FileRun[];
};

export type FileRoom = { readonly id: string; readonly project: string; readonly name: string; readonly createdAt: number; readonly removedAt: number | null; readonly bots: readonly string[] };

export type FileMessage = {
  readonly id: string;
  readonly author: FileAuthor;
  readonly room: string | null;
  readonly to: readonly { readonly bot: string; readonly isDelivered: boolean }[] | null;
  readonly text: string;
  readonly createdAt: number;
  readonly quotes: string | null;
};

export type FileNote = {
  readonly project: string;
  readonly author: FilePerson;
  readonly text: string;
  readonly isDecision: boolean;
  readonly createdAt: number;
  readonly removedAt: number | null;
  readonly removedBy: FilePerson | null;
};

export type TeamFile = {
  readonly projects: readonly FileProject[];
  readonly bots: readonly FileBot[];
  readonly epics: readonly FileEpic[];
  readonly cards: readonly FileCard[];
  readonly rooms: readonly FileRoom[];
  readonly messages: readonly FileMessage[];
  readonly notes: readonly FileNote[];
  // What the program that made the file couldn't write in it.
  readonly leftOut: readonly { readonly kind: string; readonly count: number; readonly why: string }[];
};
