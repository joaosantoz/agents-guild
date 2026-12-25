export type ModelAndEffort = { readonly model: string; readonly effort: string | null };
export type ChosenModel = { readonly model: string; readonly effort: string };
export type ModelOption = { readonly model: string; readonly efforts: readonly string[]; readonly defaultEffort: string | null };

export type QuestionAnswer =
  | { readonly kind: "accepted" }
  | { readonly kind: "refused"; readonly words: string | null }
  | { readonly kind: "failed"; readonly reason: "noAnswer" | "limitReached" | "agentError"; readonly words: string | null };

// "ask" sends one short question to the model, outside the terminal and the folder of the bot.
export interface Models {
  readonly options: readonly ModelOption[];
  ask(choice: ChosenModel): Promise<QuestionAnswer>;
}

export type AcceptedWorks = { readonly kind: "wait" | "stopNotKnown" } | { readonly kind: "stop"; readonly keys: readonly string[] };
export type FailureReason = "noAnswer" | "limitReached" | "agentError" | "notClosed" | "notOpened";
export type ChangeStep = "waiting" | "asking" | "closing" | "opening";

export type ChangeEnd = { readonly kind: "done" } | { readonly kind: "refused"; readonly words: string | null } | { readonly kind: "failed"; readonly reason: FailureReason; readonly words: string | null };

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
} & ({ readonly kind: ChangeStep } | (ChangeEnd & { readonly endedAtMilliseconds: number }));

export type ModelState = {
  readonly chosen: ChosenModel | null;
  readonly used: ModelAndEffort | null;
  readonly open: SavedModelChange | null;
  readonly last: SavedModelChange | null;
  readonly lastDone: SavedModelChange | null;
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
  before(bot: number): BeforeClosing;
  step(change: number, from: ChangeStep, to: ChangeStep, canGo: (before: BeforeClosing) => boolean, nowMilliseconds: number): boolean;
  answered(change: number, nowMilliseconds: number): void;
  // Saved before the terminal is closed. Its end is then never the user turning the bot off.
  willClose(change: number, session: number): void;
  askedToClose(session: number): boolean;
  sessionClosed(change: number, nowMilliseconds: number): boolean;
  chooseForStart(change: number, nowMilliseconds: number): boolean;
  // Undoes chooseForStart when the start was refused and no session began.
  waitAgain(change: number, nowMilliseconds: number): boolean;
  end(change: number, end: ChangeEnd, nowMilliseconds: number): boolean;
  cancel(change: number, nowMilliseconds: number): "cancelled" | "changing" | "replaced" | "notFound";
  hide(change: number, nowMilliseconds: number): "hidden" | "replaced" | "notFound";
}

export const worksOutside = (works: readonly string[], keys: readonly string[]): boolean => works.some((key) => !keys.includes(key));
