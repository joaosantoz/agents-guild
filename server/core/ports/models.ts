export type ModelAndEffort = { readonly model: string; readonly effort: string | null };
export type ChosenModel = { readonly model: string; readonly effort: string };
export type ModelOption = { readonly model: string; readonly efforts: readonly string[]; readonly defaultEffort: string | null };

export type QuestionAnswer =
  | { readonly kind: "accepted" }
  | { readonly kind: "refused"; readonly words: string | null }
  | { readonly kind: "failed"; readonly reason: "noAnswer" | "limitReached" | "agentError"; readonly words: string | null };

// "from" is what the conversation used before, or null when the agent didn't say it.
export type ConversationChange = { readonly kind: "changed"; readonly from: ModelAndEffort | null } | { readonly kind: "failed"; readonly reason: "noAnswer" | "agentError"; readonly words: string | null };

export type OptionsRead = { readonly kind: "read" } | { readonly kind: "notRead"; readonly words: string | null };

// "ask" sends one short question to the model, outside the terminal and the folder of the bot.
export interface Models {
  // Null until the agent was asked for its list.
  readonly options: readonly ModelOption[] | null;
  // Only of an agent that has to be asked. The agent says for how long its list is good, and after a failure the next call asks again.
  readOptions?(): Promise<OptionsRead>;
  ask(choice: ChosenModel): Promise<QuestionAnswer>;
  // For an agent that keeps the model in the conversation, and not in the command that opens it. Only with its terminal closed, because two programs would write in the same conversation. It can be repeated.
  changeIn?(folder: string, conversation: string, to: ChosenModel): Promise<ConversationChange>;
}

export type AcceptedWorks = { readonly kind: "wait" | "stopNotKnown" } | { readonly kind: "stop"; readonly keys: readonly string[] };
export type FailureReason = "noAnswer" | "limitReached" | "agentError" | "notClosed" | "notOpened";
export type ChangeStep = "waiting" | "asking" | "closing" | "opening";

export type ChangeEnd = { readonly kind: "done" } | { readonly kind: "refused"; readonly words: string | null } | { readonly kind: "failed"; readonly reason: FailureReason; readonly words: string | null };

export const longestModelReason = 500;

// The changes that bots ask for: of one bot by all the others, and by one bot of any other.
export const changesOfBot = { most: 2, inMilliseconds: 3_600_000 };
export const changesByBot = { most: 10, inMilliseconds: 3_600_000 };

// After an undo of the user, no bot changes that model for this long.
export const undoHoldsFor = 86_400_000;

// The name is the one of now, or the last one of a bot that was removed. If the change replaced a choice of the user, that choice is its "from".
export type ChangeAuthor = { readonly bot: number; readonly name: string; readonly reason: string; readonly replacesUser: boolean };

// The author is the bot of the session, and never a name that somebody gives. "replacesUser" is what the command accepts.
export type BotModelChange = { readonly session: number; readonly name: string; readonly to: ChosenModel; readonly reason: string; readonly replacesUser: boolean };

export type BotModelRefusal =
  | { readonly kind: "callerNotFound" }
  | { readonly kind: "mayNotChange" | "notFound" | "itself" | "beingRemoved" | "botArchived" | "modelChanging" | "userWaits" | "chosenByUser" }
  | { readonly kind: "anotherWaits"; readonly name: string }
  | { readonly kind: "undoneByUser" | "limitOfBot" | "limitOfAuthor"; readonly untilMilliseconds: number };

export type SavedModelChange = {
  readonly id: number;
  readonly bot: number;
  readonly to: ChosenModel;
  readonly from: ModelAndEffort | null;
  readonly accepts: AcceptedWorks;
  readonly closes: number | null;
  readonly opens: number | null;
  readonly answeredAtMilliseconds: number | null;
  readonly askedAtMilliseconds: number;
  readonly stepAtMilliseconds: number;
  readonly isHidden: boolean;
  // Null for the user.
  readonly by: ChangeAuthor | null;
} & ({ readonly kind: ChangeStep } | (ChangeEnd & { readonly endedAtMilliseconds: number }));

export type ModelState = {
  readonly chosen: ChosenModel | null;
  readonly used: ModelAndEffort | null;
  readonly open: SavedModelChange | null;
  readonly last: SavedModelChange | null;
  readonly lastDone: SavedModelChange | null;
  // Set when the last choice is an undo of the user. The hour can be over.
  readonly undoneUntilMilliseconds: number | null;
};

export type NewModelChange = { readonly request: string; readonly bot: number; readonly to: ChosenModel; readonly from: ModelAndEffort | null; readonly accepts: AcceptedWorks; readonly undoes: number | null };

// What the queue has for the bot, read in the transaction that takes a step.
export type BeforeClosing = { readonly isOn: boolean; readonly hasOpenDelivery: boolean; readonly isInDoubt: boolean; readonly held: string | null; readonly session: number | null };

export interface ModelStore {
  state(bot: number): ModelState | null;
  open(): readonly SavedModelChange[];
  byId(change: number): SavedModelChange | null;
  byRequest(request: string): (NewModelChange & { readonly id: number }) | null;
  begin(change: NewModelChange, nowMilliseconds: number): { readonly kind: "saved"; readonly id: number } | { readonly kind: "changing" };
  // Any bot of the project of the session, also itself.
  botFor(session: number, name: string): { readonly kind: "found"; readonly bot: number } | { readonly kind: "callerNotFound" | "notFound" };
  mayBeginAsBot(change: BotModelChange, nowMilliseconds: number): BotModelRefusal | { readonly kind: "allowed"; readonly bot: number; readonly author: number; readonly isOfUser: boolean };
  // Reads everything of mayBeginAsBot again in the transaction that saves the change.
  beginAsBot(change: BotModelChange, from: ModelAndEffort | null, nowMilliseconds: number): BotModelRefusal | { readonly kind: "saved" };
  before(bot: number): BeforeClosing;
  step(change: number, from: ChangeStep, to: ChangeStep, canGo: (before: BeforeClosing) => boolean, nowMilliseconds: number): boolean;
  answered(change: number, nowMilliseconds: number): void;
  // Saved before the terminal is closed. Its end is then never the user turning the bot off.
  willClose(change: number, session: number): void;
  askedToClose(session: number): boolean;
  sessionClosed(change: number, nowMilliseconds: number): boolean;
  chooseForStart(change: number, nowMilliseconds: number): boolean;
  // What the agent says that the conversation used, when the app didn't know it.
  usedBefore(change: number, from: ModelAndEffort): void;
  // The model of before a change whose terminal didn't open, while no other session began. The conversation can still have the new one.
  toPutBack(bot: number): ChosenModel | null;
  // Undoes chooseForStart when the start was refused and no session began.
  waitAgain(change: number, nowMilliseconds: number): boolean;
  end(change: number, end: ChangeEnd, nowMilliseconds: number): boolean;
  cancel(change: number, nowMilliseconds: number): "cancelled" | "changing" | "replaced" | "notFound";
  hide(change: number, nowMilliseconds: number): "hidden" | "replaced" | "notFound";
}

export const worksOutside = (works: readonly string[], keys: readonly string[]): boolean => works.some((key) => !keys.includes(key));
