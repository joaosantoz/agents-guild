import type { AcceptedWorks, BeforeClosing, ChosenModel, ModelAndEffort, ModelOption, ModelState, SavedModelChange } from "../ports/models.ts";
import { worksOutside } from "../ports/models.ts";
import type { Terminal } from "../ports/terminals.ts";
import type { BackgroundView } from "./background.ts";
import type { BotState } from "./rules.ts";
import { hasStopped } from "./turn-end.ts";

export type TurnWait = "question" | "permission" | "messageInDoubt" | "textInBox" | "turn" | "turnOrBackground" | "notKnownIfWorking" | "background" | "backgroundNotKnown";

export type SeenBot = {
  readonly state: BotState["kind"];
  readonly status: Terminal["status"];
  readonly isAtRest: boolean;
  readonly hasText: boolean;
  readonly background: BackgroundView;
};

const starting: readonly BotState["kind"][] = ["waiting", "opening", "starting"];

export const isKnownSoon = (background: BackgroundView): boolean => background.kind === "notKnown" && background.whenStopped === true;

// In this order the page shows only one reason at a time.
export function waitForTurn(before: BeforeClosing, { state, status, isAtRest, hasText, background }: SeenBot): TurnWait | null {
  if (status?.state === "blocked") return status.blockedKind === "permission" ? "permission" : "question";
  if (before.isInDoubt) return "messageInDoubt";
  if (before.held !== null || hasText) return "textInBox";
  if (before.hasOpenDelivery || (status?.state === "working" && !isAtRest)) return isKnownSoon(background) ? "turnOrBackground" : "turn";
  if (starting.includes(state) || !(isAtRest || hasStopped(status?.state ?? null))) return "notKnownIfWorking";
  return null;
}

export function waitForWorks(accepts: AcceptedWorks, background: BackgroundView): TurnWait | null {
  // It is known in a moment, when the agent stops, so nothing is closed before that.
  if (isKnownSoon(background)) return "backgroundNotKnown";
  if (background.kind === "notKnown") return accepts.kind === "stopNotKnown" ? null : "backgroundNotKnown";
  if (accepts.kind === "stop") return worksOutside(background.keys, accepts.keys) ? "background" : null;
  return background.total > 0 ? "background" : null;
}

export const waitOf = (before: BeforeClosing, seen: SeenBot, accepts: AcceptedWorks): TurnWait | null => waitForTurn(before, seen) ?? waitForWorks(accepts, seen.background);

export const isSamePair = (one: ModelAndEffort | null, other: ModelAndEffort | null): boolean => one?.model === other?.model && one?.effort === other?.effort;

export type ModelNow = { readonly kind: "notKnown" } | ({ readonly kind: "answered" | "willUse" } & ModelAndEffort);

export function nowOf({ chosen, used }: ModelState, hasSession: boolean): ModelNow {
  if (hasSession && used) return { kind: "answered", ...used };
  return chosen ? { kind: "willUse", ...chosen } : { kind: "notKnown" };
}

const known = (now: ModelNow): ModelAndEffort | null => (now.kind === "notKnown" ? null : { model: now.model, effort: now.effort });

export const presentOf = known;

export function optionOf(options: readonly ModelOption[], pair: ModelAndEffort | null): ChosenModel | null {
  const option = options.find(({ model }) => model === pair?.model);
  const effort = option?.efforts.find((one) => one === pair?.effort);
  return option && effort !== undefined ? { model: option.model, effort } : null;
}

// Only a model of the list comes back: the app can't know if an older one had a larger window.
// A list that wasn't asked for yet refuses nothing: the agent is asked about the model before the change.
export function beforeOf(options: readonly ModelOption[] | null, { lastDone }: ModelState): (ChosenModel & { readonly change: number }) | null {
  const from = lastDone?.from ?? null;
  const unread = from && from.effort !== null ? { model: from.model, effort: from.effort } : null;
  const choice = options ? optionOf(options, from) : unread;
  return lastDone && choice && { ...choice, change: lastDone.id };
}

export type ChangeRefusal = "botNotFound" | "worksChanged" | "modelChanging" | "botCantChange" | "optionNotFound" | "alreadyUses" | "requestReused" | "wouldStopWork" | "changeReplaced" | "changeNotFound";

export function refusalOfWorks(accepts: AcceptedWorks, background: BackgroundView): "worksChanged" | null {
  if (accepts.kind === "wait" || background.kind === "notKnown") return null;
  return worksOutside(background.keys, accepts.kind === "stop" ? accepts.keys : []) ? "worksChanged" : null;
}

const cantChange: readonly BotState["kind"][] = ["removing", "turningOff", "notStarted", "stuck", ...starting];

export type ModelCase = { readonly kind: "free" | "off" | "cantChange" | "notSupported" } | { readonly kind: "waits"; readonly waitsFor: TurnWait };

export function caseOf(isSupported: boolean, before: BeforeClosing, seen: SeenBot): ModelCase {
  if (!isSupported) return { kind: "notSupported" };
  if (seen.state === "off") return { kind: "off" };
  if (cantChange.includes(seen.state)) return { kind: "cantChange" };
  const waitsFor = waitForTurn(before, seen);
  return waitsFor ? { kind: "waits", waitsFor } : { kind: "free" };
}

export const isChanging = (change: SavedModelChange | null): boolean => change !== null && ["asking", "closing", "opening"].includes(change.kind);
