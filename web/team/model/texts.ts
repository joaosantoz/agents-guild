import type { BotModel, ModelAndEffort, ModelChange, TurnWait } from "../../../contract/model.ts";
import type { BotView } from "../../../contract/team.ts";
import { hourText, whenText } from "../../usage/hours.ts";

export type LineAction = "undo" | "close" | "cancel" | "changeNow" | "chooseAnother";
export type ChangeLine = { readonly text: string; readonly tone: "active" | "quiet" | "review" | "alert"; readonly actions: readonly LineAction[] };

type Failure = Extract<ModelChange, { readonly kind: "failed" }>["reason"];

const notKnown = "model not known";

const waits: Readonly<Record<TurnWait | "start", string>> = {
  start: "when you turn it on.",
  question: "when you answer its question and this turn ends.",
  permission: "when you answer its permission request and this turn ends.",
  messageInDoubt: "when you solve the message that wasn't confirmed.",
  textInBox: "when its message box is empty.",
  turn: "when it finishes this turn.",
  turnOrBackground: "when it stops. The app can't tell its turn from a work in the background, and one that never ends, such as a server, holds the change.",
  notKnownIfWorking: "when it is free.",
  background: "when its work in the background ends.",
  backgroundNotKnown: "when its work in the background ends, but the app can't see that work now.",
};

const failures: Readonly<Record<Failure, (agent: string) => string>> = {
  noAnswer: (agent) => `${agent} didn't answer in 30 seconds.`,
  limitReached: () => "The account reached its limit.",
  agentError: (agent) => `${agent} answered with an error.`,
  notClosed: () => "The app couldn't close its terminal.",
  notOpened: () => "It didn't open with this model.",
};

export const usedText = ({ model, effort }: ModelAndEffort): string => `${model}, ${effort === null ? "effort not known" : `${effort} effort`}`;

export type Part = { readonly text: string; readonly isName: boolean };

// A name goes to the next line whole, with the comma after it.
export function partsOf(text: string, { to, from }: ModelChange): readonly Part[] {
  const names = [to.model, ...(from ? [from.model] : [])];
  const pieces = names.reduce<readonly string[]>((parts, name) => parts.flatMap((part) => (names.includes(part.replace(/,$/, "")) ? [part] : part.replaceAll(`${name},`, `\n${name},\n`).split("\n"))), [text]);
  return pieces.filter(Boolean).map((piece) => ({ text: piece, isName: names.includes(piece.replace(/,$/, "")) }));
}

const isForStart = ({ change }: BotModel) => change?.kind === "waiting" && change.waitsFor === "start";

// The new model of a bot that is off is already in the line of the change, so the list keeps the one before.
export function listedText(model: BotModel): string {
  const listed = isForStart(model) ? model.change?.from : model.now.kind !== "notKnown" && model.now;
  return listed ? usedText(listed) : notKnown;
}

export function presentText({ state }: BotView, model: BotModel): string {
  if (isForStart(model)) return listedText(model);
  return `${state.kind === "off" ? "When it is turned on" : "Now"}: ${listedText(model)}`;
}

function endText({ name, agent }: BotView, change: Extract<ModelChange, { readonly kind: "refused" | "failed" }>): string {
  const said = change.words === null ? "" : ` ${agent} says: "${change.words}"`;
  const earlier = change.from ? usedText(change.from) : "the one before";
  const still = `${name} still uses ${earlier}.`;
  if (change.kind === "refused") return `Not changed to ${usedText(change.to)}.${said || ` ${agent} didn't say why.`} ${still}`;
  return `Not changed to ${usedText(change.to)}. ${failures[change.reason](agent)}${said} ${change.reason === "notOpened" ? `The app went back to ${earlier}.` : still}`;
}

function doneText({ name }: BotView, { to, from, confirmation, endedAtMilliseconds }: Extract<ModelChange, { readonly kind: "done" }>, now: number): string {
  const isConfirmed = confirmation === "confirmed";
  const what = isConfirmed && from ? `Changed from ${usedText(from)},` : `Changed to ${usedText(to)},`;
  return `${whenText(what, endedAtMilliseconds, now)}.${isConfirmed ? "" : ` The next answer of ${name} confirms it.`}`;
}

// Who asked for the change, and the choice of the user that it replaces. The user reads it as it was written, in one line.
export function authorTexts({ by, from, kind }: ModelChange): readonly string[] {
  if (!by) return [];
  const isOpen = kind === "waiting" || kind === "changing";
  const isReplacing = by.replacesUser && (isOpen || kind === "done");
  const choice = from ? `your choice of ${usedText(from)}` : "your choice";
  return [`${by.name} asked for it: "${by.reason}"`, ...(isReplacing ? [`It ${isOpen ? "replaces" : "replaced"} ${choice}.`] : [])];
}

export function heldText({ heldUntilMilliseconds: until }: BotModel, now: number): string | null {
  return until !== null && until > now ? `You undid the last change, so no bot can change it until ${hourText(until, now)}.` : null;
}

export const modelChangerQuestion = (name: string, project: string) => ({
  title: `Let ${name} change the model of other bots?`,
  text: `It will be able to choose, by itself, the model and the effort of the other bots of ${project}.`,
  points: [
    "A change waits until the bot ends its turn and its work in the background.",
    `Before each change, the app asks the new model for one word, which spends a little of your plan. Each bot can be changed up to 2 times in 1 hour, and ${name} can make up to 10 changes in 1 hour.`,
    "The profile says who changed it and why, and you can undo it. After an undo, no bot changes that model for 24 hours.",
  ],
});

export const modelChangerText = (isModelChanger: boolean, project: string): string => (isModelChanger ? `Only the other bots of ${project}, never its own.` : "It can't change the model of a bot.");

export const modelChangerTakenBackText = "Taken back. What it changed stays, and its changes that were waiting are cancelled.";

export function changeLine(bot: BotView, { change, before }: BotModel, now: number): ChangeLine | null {
  if (!change) return null;
  if (change.kind === "changing") return { text: `Changing to ${usedText(change.to)}…`, tone: "active", actions: [] };
  if (change.kind === "waiting") {
    const { waitsFor, to } = change;
    const isForWork = waitsFor === "background" || waitsFor === "backgroundNotKnown";
    return { text: `Changes to ${usedText(to)}, ${waits[waitsFor]}`, tone: waitsFor === "backgroundNotKnown" ? "review" : "active", actions: isForWork ? ["changeNow", "cancel"] : ["cancel"] };
  }
  if (change.kind === "done") return { text: doneText(bot, change, now), tone: "quiet", actions: before ? ["undo", "close"] : ["close"] };
  return { text: endText(bot, change), tone: "alert", actions: ["chooseAnother", "close"] };
}
