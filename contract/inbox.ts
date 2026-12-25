import type { HeldBox } from "./queue.ts";

export type RepeatMessageRequest = { readonly mayRepeatWork: true };

export type RepeatMessageAnswer = { readonly message: number };

// `thread` is the first message of the thread, and is absent outside a thread.
type EndedMessage = { readonly delivery: number; readonly room: number | null; readonly thread?: number; readonly message: number | null; readonly reason: string; readonly text: string };

type LineOfBot = { readonly bot: number; readonly sinceMilliseconds: number };

export type InboxLineView =
  | (LineOfBot & { readonly kind: "asks"; readonly call: number; readonly calls: number; readonly paragraph: string; readonly place: { readonly kind: "chat"; readonly delivery: number } | { readonly kind: "room"; readonly room: number; readonly thread?: number; readonly delivery: number | null; readonly message: number } | { readonly kind: "card"; readonly number: number } })
  | (LineOfBot & { readonly kind: "needsUser"; readonly number: number; readonly run: number; readonly question: number; readonly text: string | null })
  | (LineOfBot & { readonly kind: "checkFailed" | "checkNeedsUser"; readonly card: { readonly number: number; readonly title: string } })
  | (LineOfBot & { readonly kind: "question"; readonly address: string; readonly isKnown: boolean; readonly limit?: { readonly untilMilliseconds: number | null; readonly hasEnded: boolean } })
  | (LineOfBot & { readonly kind: "off"; readonly reason: "terminal closed" | "opened too often" | "not opened after a limit" })
  | (LineOfBot & { readonly kind: "oldTerminal"; readonly address: string; readonly createdAtMilliseconds: number })
  | (LineOfBot & { readonly kind: "stopped"; readonly inDoubt: readonly number[]; readonly interrupted: readonly EndedMessage[]; readonly box: HeldBox | null; readonly waiting: number })
  | (LineOfBot & { readonly kind: "failed"; readonly failures: readonly EndedMessage[]; readonly lastFailureAtMilliseconds: number | null })
  | (LineOfBot & { readonly kind: "pair"; readonly other: number })
  | (LineOfBot & { readonly kind: "waits"; readonly messages: number; readonly why: string })
  // One for each agent, with the first of the bots that wait.
  | (LineOfBot & { readonly kind: "limit"; readonly agent: string; readonly bots: readonly number[]; readonly nextTryAtMilliseconds: number | null });

export type InboxView = {
  readonly lines: readonly InboxLineView[];
  readonly areQuestionsKnown: boolean;
  readonly botsWithNameOfUser: readonly number[];
};
