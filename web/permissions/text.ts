import type { BotPermissions, ClosedPermission, OpenPermission, PermissionContent, PermissionDecision, TerminalOnly } from "../../contract/permission.ts";
import { timeText } from "../team/queue-text.ts";
import { type Attempt, longestAnswer, type Watched } from "./model.ts";

export type Foot = { readonly text: string; readonly isWarning: boolean; readonly buttons: "on" | "off" | null };
export type Ended = { readonly text: string; readonly mark: "check" | "cross" | "warning" | null; readonly hasTerminal: boolean };
export type OnlyTerminal = { readonly title: string; readonly text: string };

const words: Readonly<Record<PermissionDecision, string>> = { allow: "allowed", deny: "denied" };
const lookThere = "Look at the terminal.";
const notConfirmed = `Your answer was sent, but Claude Code didn't confirm it. ${lookThere}`;
const noAnswer = `The server didn't answer, so the app doesn't know if your answer arrived. ${lookThere}`;

export const titleOf = (name: string): string => `${name} asks to run a command`;

export const askedText = ({ asks, answer }: OpenPermission): string => (asks === "command" && !isUnsure(answer) ? "Asks to run a command" : "Asks for a permission");

function isUnsure(answer: OpenPermission["answer"]): boolean {
  return answer.kind === "terminal" && (answer.reason === "notProved" || answer.reason === "anotherRequest");
}

export const tooLongToRead = (name: string): OnlyTerminal => ({ title: titleOf(name), text: "It is too long to show here whole." });

// The time to answer can end while the command is on the screen, so that case keeps the box of the command.
export function onlyTerminal(name: string, { tool, answer }: OpenPermission): OnlyTerminal | null {
  if (answer.kind !== "terminal" || answer.reason === "waitEnded") return null;
  const cases: Readonly<Record<Exclude<TerminalOnly, "waitEnded">, OnlyTerminal>> = {
    notACommand: { title: `${name} asks for a permission`, text: `${tool === null ? "" : `It is about: ${tool}. `}This page can only answer commands.` },
    subagent: { title: `A subagent of ${name} asks for a permission`, text: `This page can only answer commands of ${name} itself.` },
    tooLong: tooLongToRead(name),
    unknownField: { title: titleOf(name), text: "It has an option that this page doesn't know." },
    unreadable: { title: `${name} asks for something`, text: "The app doesn't know what it asks. Read it in the terminal." },
    notProved: { title: `${name} asks for a permission`, text: "The app can't be sure that what it received is what the terminal asks. Read it there." },
    anotherRequest: { title: `${name} asks for a permission`, text: "The app can't be sure that what it received is what the terminal asks. Read it there." },
  };
  return cases[answer.reason];
}

// Why the page can't show the question that is open, or null when it is of another agent.
export function offText({ place }: Pick<BotPermissions, "place">, agent: string): string | null {
  if (agent !== "claude" || place === "here") return null;
  if (place === "off") return "Answering commands here is off. The README says how to turn it on.";
  if (place === "afterReopening") return "To answer commands here next time, turn this bot off and on again.";
  return "This bot starts with its own --settings, so commands can't be answered here.";
}

function limitText(milliseconds: number): string {
  const seconds = Math.round(milliseconds / 1000);
  if (seconds < 120) return seconds === 1 ? "1 second" : `${seconds} seconds`;
  const rest = seconds % 60;
  return `${Math.floor(seconds / 60)} minutes${rest ? ` and ${rest} ${rest === 1 ? "second" : "seconds"}` : ""}`;
}

export function runLines({ isInBackground, isOutsideSandbox, timeLimitMilliseconds }: PermissionContent): readonly { readonly text: string; readonly kind: "strong" | "warning" | "plain" }[] {
  return [
    ...(isInBackground ? [{ text: "Runs in the background, and the bot goes on without waiting.", kind: "strong" } as const] : []),
    ...(isOutsideSandbox ? [{ text: "Runs outside the sandbox.", kind: "warning" } as const] : []),
    ...(timeLimitMilliseconds === null ? [] : [{ text: `Stops after ${limitText(timeLimitMilliseconds)}, if it hasn't ended.`, kind: "plain" } as const]),
  ];
}

const isOpposite = ({ decision, counted }: Attempt): boolean => counted !== null && counted !== decision;
const alreadyText = (attempt: Attempt, counted: PermissionDecision): string => `${isOpposite(attempt) ? "Your answer wasn't used. " : ""}This request was already answered: ${words[counted]}.`;

const says = (text: string, isWarning = false): Foot => ({ text, isWarning, buttons: null });

export type Seen = { readonly attempt: Attempt | null; readonly isConnected: boolean; readonly isRead: boolean; readonly linesBelow: number; readonly isReady: boolean; readonly now: number };

function sentFoot(attempt: Attempt | null, sent: { readonly decision: PermissionDecision; readonly atMilliseconds: number }, now: number): Foot {
  if (attempt && isOpposite(attempt)) return says(alreadyText(attempt, sent.decision), true);
  if (now - sent.atMilliseconds >= longestAnswer) return says(notConfirmed, true);
  if (!attempt || attempt.kind === "alreadyAnswered") return says(`This request was already answered: ${words[sent.decision]}.`);
  return says(sent.decision === "allow" ? "Allowing…" : "Denying…");
}

// The text beside the buttons, and if they are there. "isReady" is false while the box has just appeared.
export function footOf({ request, answer }: OpenPermission, { attempt: last, isConnected, isRead, linesBelow, isReady, now }: Seen): Foot {
  const attempt = last?.request === request ? last : null;
  if (answer.kind === "sent") return sentFoot(attempt, answer, now);
  if (attempt?.kind === "sent" || attempt?.kind === "alreadyAnswered") return sentFoot(attempt, { decision: attempt.counted ?? attempt.decision, atMilliseconds: attempt.atMilliseconds }, now);
  if (attempt?.kind === "lost") return says(noAnswer, true);
  if (answer.kind === "terminal") return says("The time to answer here ended. Answer in the terminal.");
  if (attempt?.kind === "sending") return says(attempt.decision === "allow" ? "Allowing…" : "Denying…");
  if (attempt?.kind === "closed") return says(`Your answer wasn't sent. ${lookThere}`, true);
  if (attempt?.kind === "refused") return says(`The server refused your answer. ${lookThere}`, true);
  if (!isConnected) return { text: "No connection. Your answer can't be sent now.", isWarning: false, buttons: "off" };
  if (!isRead) return { text: `Read to the end to answer.${linesBelow ? ` ${linesBelow} more ${linesBelow === 1 ? "line" : "lines"}.` : ""}`, isWarning: false, buttons: "off" };
  const buttons = isReady ? "on" : "off";
  if (attempt) return { text: "Your answer may not have arrived. Answer again, or look at the terminal.", isWarning: true, buttons };
  return { text: "", isWarning: false, buttons };
}

function howText({ how, closedAtMilliseconds }: ClosedPermission, isKnownUnsent: boolean, now: number): Ended {
  const time = timeText(closedAtMilliseconds, now);
  if (how === "allowed") return { text: `You allowed this command at ${time}.`, mark: "check", hasTerminal: false };
  if (how === "denied") return { text: `You denied this command at ${time}.`, mark: "cross", hasTerminal: false };
  if (how === "answeredInTerminal") return { text: "Answered in the terminal.", mark: null, hasTerminal: false };
  if (how === "deniedOrStoppedInTerminal") return { text: "Denied or stopped in the terminal. Nothing was allowed.", mark: null, hasTerminal: false };
  return { text: `The app doesn't know how this request ended. ${isKnownUnsent ? "Nothing was sent from here. " : ""}${lookThere}`, mark: "warning", hasTerminal: true };
}

export function endedOf(last: ClosedPermission, { attempt: given, watched, hasNext, now }: { readonly attempt: Attempt | null; readonly watched: Watched | null; readonly hasNext: boolean; readonly now: number }): Ended {
  const attempt = given?.request === last.request ? given : null;
  const isAnswer = last.how === "allowed" || last.how === "denied";
  const isKnownUnsent = attempt === null && watched?.request === last.request && !watched.wasSent;
  const ended = howText(last, isKnownUnsent, now);
  const next = hasNext ? " There is a new request below." : "";
  if (attempt?.counted && isOpposite(attempt)) return { text: `${alreadyText(attempt, attempt.counted)}${next}`, mark: "warning", hasTerminal: false };
  if (attempt?.kind === "closed") return { ...ended, text: `Your answer wasn't sent. ${ended.text}${next}` };
  if (last.how === "notKnown" && attempt?.kind === "sent") return { text: `${notConfirmed}${next}`, mark: "warning", hasTerminal: true };
  if (attempt && !isAnswer && attempt.kind !== "refused") return { text: `${last.how === "notKnown" ? noAnswer : ended.text}${next}`, mark: ended.mark, hasTerminal: ended.hasTerminal };
  return { ...ended, text: `${ended.text}${next}` };
}
