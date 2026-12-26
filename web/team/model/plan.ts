import type { AcceptedBackground, BotModel, TurnWait } from "../../../contract/model.ts";
import type { BackgroundView, BotView } from "../../../contract/team.ts";

export type Plan = {
  readonly texts: readonly string[];
  readonly worksText: string | null;
  readonly note: string | null;
  readonly stop: string | null;
  readonly change: string;
  readonly accepted: AcceptedBackground["kind"];
};

const reasons: Readonly<Record<Exclude<TurnWait, "background" | "backgroundNotKnown">, (name: string) => string>> = {
  question: (name) => `${name} waits for your answer. The change waits until you answer and this turn ends.`,
  permission: (name) => `${name} waits for your permission. The change waits until you answer and this turn ends.`,
  messageInDoubt: (name) => `The app doesn't know if ${name} received a message. The change waits until you solve it in its conversation.`,
  textInBox: (name) => `The message box of ${name} may have text. The change waits until it is empty.`,
  turn: (name) => `${name} is working. The change waits until it finishes this turn.`,
  turnOrBackground: (name) => `${name} is working. The app can't tell its turn from a work in the background, so the change waits until both end. One that never ends, such as a server, holds it.`,
  notKnownIfWorking: (name) => `The app doesn't know if ${name} is working now. The change waits until it is free.`,
};

const simple = { worksText: null, note: null, stop: null, change: "Change", accepted: "wait" } as const;

export function planOf({ name, background }: BotView, { case: present }: BotModel): Plan {
  if (present.kind === "off") return { ...simple, texts: [`${name} is off. It begins with this model when you turn it on.`] };
  const waitsFor = present.kind === "waits" ? present.waitsFor : null;
  const reason = waitsFor === null || waitsFor === "background" || waitsFor === "backgroundNotKnown" ? null : reasons[waitsFor](name);
  if (background.kind === "notKnown" && !background.whenStopped) {
    return { ...simple, texts: [...(reason ? [reason] : []), `The app doesn't know if ${name} has work in the background. If it has, the change stops it.`], accepted: "stopNotKnown" };
  }
  if (background.kind === "known" && background.total) {
    const [works, it, end] = background.total === 1 ? ["this work", "it", "it ends"] : ["these works", "them", "they end"];
    const isTurn = waitsFor === "turn";
    return {
      texts: reason && !isTurn ? [reason] : [],
      worksText: `The change stops ${works} in the background:`,
      note: isTurn ? `${name} is also working. The change never stops its turn.` : null,
      stop: `Stop ${it} and change`,
      change: `Change when ${end}`,
      accepted: "wait",
    };
  }
  return { ...simple, texts: [reason ?? `${name} goes on in the same conversation. Messages that arrive meanwhile wait.`] };
}

// The user accepts only the works that were on the screen for a while, and never one that appeared under the mouse.
export function hasUnseenWork(seen: BackgroundView, present: BackgroundView): boolean {
  if (present.kind === "notKnown") return seen.kind === "known" && !present.whenStopped;
  const keys = new Set(seen.kind === "known" ? seen.keys : []);
  return present.keys.some((key) => !keys.has(key));
}

export const mayCostMore = ({ now, before }: BotModel, isAnotherModel: boolean): boolean => isAnotherModel && (now.kind === "answered" || before !== null);
