import type { RoomCallsAnswer, RoomCallState, RoomCallView, RoomMessageView, RoomTurnView, RoomView } from "../../contract/rooms.ts";
import type { Finding } from "./model.ts";

export type NameOf = (bot: number) => string;

const states: Readonly<Record<RoomCallState, string>> = {
  waiting: "waiting",
  sending: "being sent",
  arrived: "answering",
  unconfirmed: "not confirmed",
  finished: "answered",
  failed: "failed",
  interrupted: "interrupted",
  cancelled: "not answered",
};

const passed: Readonly<Record<Extract<RoomTurnView, { readonly kind: "passed" }>["because"], string>> = {
  botOff: "it is off",
  botHeld: "a message to it is held",
  inAnotherTurn: "it is busy with something else",
  questionOpen: "it has a question open",
  noAnswer: "it took too long",
};

// The reason that the server gives to a call that ended with a Stop on the page.
const stoppedByUser = "stopped by the user";

const quoted = ({ reason, detail }: Pick<RoomCallView, "reason" | "detail">): string | null => [reason, detail].filter(Boolean).join(": ") || null;

export type CallLine = { readonly text: string; readonly action: "callAgain" | "call" | null };

export function callLine(call: RoomCallView, limit?: string): CallLine {
  if (limit) return { text: limit, action: null };
  if (call.kind === "over the limit" && call.delivery === null) return { text: `${call.name} wasn't called: the bots called each other too many times in a row.`, action: "call" };
  if (call.state === "interrupted" && call.reason === stoppedByUser) return { text: `${call.name}: you stopped it.`, action: null };
  const why = quoted(call);
  const state = call.state === null ? "called" : states[call.state];
  return { text: why === null ? `${call.name}: ${state}.` : `${call.name}: ${state} (${why}).`, action: call.state === "failed" ? "callAgain" : null };
}

export function alreadyCalledText(messages: readonly RoomMessageView[], bot: number, name: string): string {
  const last = messages.flatMap(({ calls }) => calls).findLast((call) => call.bot === bot && call.delivery !== null);
  return `${name} was already called.${last ? ` Its last call: ${callLine(last).text}` : ""}`;
}

export function authorName({ author }: Pick<RoomMessageView, "author">): string {
  if (author.kind === "bot") return author.name;
  return author.kind === "user" ? "You" : "The app";
}

export function turnLine(turn: RoomTurnView, nameOf: NameOf): string {
  const name = nameOf(turn.bot);
  if (turn.kind === "answering") return `${name} is answering.`;
  if (turn.kind === "next") return `${name} is next.`;
  if (turn.kind === "passed") return `${name} was passed over: ${passed[turn.because]}.`;
  return turn.for === null ? `${name} waits.` : `${name} waits for ${nameOf(turn.for)}.`;
}

const goneText = { left: "left the room", removed: "was removed", archived: "is archived" } as const;

export function callsText({ bots, absent, archived = [] }: RoomCallsAnswer, nameOf: NameOf, isOff: (bot: number) => boolean, isInThread = false): string {
  const gone = `${absent ? ` ${absent.name} ${goneText[absent.because]}.` : ""}${archived.map((name) => ` ${name} is archived.`).join("")}`;
  if (!bots.length) return `No bot will answer.${gone}`;
  const names = bots.map((bot) => (isOff(bot) ? `${nameOf(bot)} (off)` : nameOf(bot))).join(", ");
  const count = bots.length === 1 ? "" : ` This calls ${bots.length} bots, and each one spends a turn.`;
  if (isInThread) return `Will answer here: ${names}. ${bots.length === 1 ? "It receives" : "They receive"} only this thread.${count}${gone}`;
  return `Will answer: ${names}.${count}${gone}`;
}

export function notFoundText(finding: Finding | null): string | null {
  if (finding === "gone") return "This message isn't in the room anymore. Below are the newest ones.";
  return finding === "notRead" ? "The server didn't give this message now. Below are the newest ones that the page could read." : null;
}

export function roomNotice(members: readonly number[], isOff: (bot: number) => boolean): string | null {
  if (!members.length) return "This room has no bots.";
  return members.every(isOff) ? "Every bot of this room is off." : null;
}

function openText(count: number): string {
  if (count === 0) return "";
  return count === 1 ? " 1 call hasn't ended." : ` ${count} calls haven't ended.`;
}

export function removeText({ openCalls }: Pick<RoomView, "openCalls">): string {
  const calls = openText(openCalls.length);
  return `The room, its threads and its messages can't be read again.${calls}`;
}
