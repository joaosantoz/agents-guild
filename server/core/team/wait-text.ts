import type { WaitReason } from "./queue.ts";

export const longestWait = 15 * 60 * 1000;

export const roomsWithoutAnswers = "bots don't answer in rooms yet";

const texts: Readonly<Record<Exclude<WaitReason["kind"], "terminal" | "boxMayHaveText">, string>> = {
  paused: "the user paused the team",
  botOff: "it is off",
  botStarting: "it is starting",
  inAnotherTurn: "it hasn't finished an earlier message",
  working: "it is working",
  questionOpen: "it has a question open for the user",
  unknownStatus: "its state isn't known",
  twoFailedTurns: "its last two turns failed, and the user decides when it goes on",
  inLine: "other messages go first",
  roomsWithoutAnswers,
  waitsTurn: "another bot has the turn in the room",
  tooEarly: "the app tries again soon",
  limitOfPair: "you two wrote too many messages in the last hour, and it goes out later",
  pairHeld: "you two wrote too many messages, and the user decides when they go on",
};

export function waitText(reason: WaitReason): string {
  if (reason.kind === "boxMayHaveText") return "its message box may have text, and the user has to look at it";
  return reason.kind === "terminal" ? "its terminal can't receive messages now" : texts[reason.kind];
}
