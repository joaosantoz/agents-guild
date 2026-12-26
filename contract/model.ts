// A null effort means that the agent didn't say it.
export type ModelAndEffort = { readonly model: string; readonly effort: string | null };

// "answered" is what the last answer of the bot says. "willUse" is what was chosen, while no answer says it yet.
export type ModelNow = { readonly kind: "notKnown" } | ({ readonly kind: "answered" | "willUse" } & ModelAndEffort);

// "turnOrBackground" is of an agent that doesn't tell its works, so the app can't tell one from its turn.
export type TurnWait = "question" | "permission" | "messageInDoubt" | "textInBox" | "turn" | "turnOrBackground" | "notKnownIfWorking" | "background" | "backgroundNotKnown";

type EndedChange =
  | { readonly kind: "done"; readonly confirmation: "nextAnswer" | "confirmed" }
  | { readonly kind: "refused"; readonly words: string | null }
  | { readonly kind: "failed"; readonly reason: "noAnswer" | "limitReached" | "agentError" | "notClosed" | "notOpened"; readonly words: string | null };

// The bot that asked for a change, with its name of now, or the last one that it had. The reason is a text of that bot.
// With "replacesUser", the choice of the user that the bot replaced is in "from".
export type ModelChangeAuthor = { readonly bot: number; readonly name: string; readonly reason: string; readonly replacesUser: boolean };

// "by" is null for a change of the user.
export type ModelChange = { readonly id: number; readonly to: ModelAndEffort; readonly from: ModelAndEffort | null; readonly by: ModelChangeAuthor | null } & (
  | { readonly kind: "waiting"; readonly waitsFor: TurnWait | "start"; readonly askedAtMilliseconds: number }
  | { readonly kind: "changing" }
  | (EndedChange & { readonly endedAtMilliseconds: number })
);

export type ModelCase = { readonly kind: "free" | "off" | "cantChange" | "notSupported" } | { readonly kind: "waits"; readonly waitsFor: TurnWait };

// "chosen" is there only when the last answer says another model or effort, and "before" only when there is something to undo.
// The change in "before" is the one that Undo undoes, also after its line was closed or while another change waits.
export type BotModel = {
  readonly now: ModelNow;
  readonly chosen: ModelAndEffort | null;
  readonly before: (ModelAndEffort & { readonly change: number }) | null;
  readonly change: ModelChange | null;
  readonly case: ModelCase;
  // Until this hour no bot can change the model, because the user undid the last change. Null when that isn't so.
  readonly heldUntilMilliseconds: number | null;
};

export type ModelOption = { readonly model: string; readonly efforts: readonly string[]; readonly defaultEffort: string | null };

// "present" is the place in the options of the model that the bot uses now, or null when it isn't one of them.
export type ModelOptionsAnswer = { readonly options: readonly ModelOption[]; readonly present: number | null };

// What the user saw and accepted about the work in the background. "stop" names the works, by the keys of BackgroundView.
export type AcceptedBackground = { readonly kind: "wait" | "stopNotKnown" } | { readonly kind: "stop"; readonly keys: readonly string[] };

export type ChangeModelRequest = { readonly request: string; readonly model: string; readonly effort: string; readonly background: AcceptedBackground };

export type UndoModelRequest = { readonly request: string };

export type ChangeModelAnswer = { readonly change: number };
