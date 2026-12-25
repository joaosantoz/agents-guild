import { type AskedOnBoard, boardActionOf, boardText, visible } from "./board-words.ts";
import { type AskedResult, resultActionOf, resultText } from "./result-words.ts";
import { startActionOf, startText } from "./start-words.ts";
import { noteActionOf, noteText } from "./note-words.ts";
import { type AskedInRoom, roomActionOf, roomText } from "./room-words.ts";
import { usageActionOf, usageText } from "./usage-words.ts";
import type { CommandAction, CommandAnswer, CommandDelivery, CommandMessage } from "../../contract/command.ts";

export const usage = `Usage:
  team bots
  team message BOT[,BOT...] "TEXT"
  team message BOT[,BOT...] < FILE
  team message list
  team message cancel MESSAGE
  team room list
  team room write ROOM "TEXT" [--in-room] [--after MESSAGE]
  team room write ROOM [--in-room] [--after MESSAGE] < FILE
  team note list [--after NOTE]
  team note add "TEXT"
  team note remove NOTE
  team usage             (shows the tokens of the bots and the limits. More: team usage --help)
  team board             (shows how to use the board)
  team card              (shows how to give the result of a card, and how to start one)
`;

type AskedMessage = CommandAction | AskedInRoom | { readonly kind: "readText"; readonly to: readonly string[] };

export type Asked = AskedMessage | (AskedOnBoard & { readonly kind: "board" }) | (AskedResult & { readonly kind: "result" });

export function actionOf(words: readonly string[]): Asked | null {
  const [command, first, second, ...others] = words;
  if (command === "board") {
    const asked = boardActionOf(words.slice(1));
    return asked && { kind: "board", ...asked };
  }
  if (command === "card") {
    const start = startActionOf(words.slice(1));
    if (start) return start;
    const asked = resultActionOf(words.slice(1));
    return asked && { kind: "result", ...asked };
  }
  if (command === "note") return noteActionOf(words.slice(1));
  if (command === "room") return roomActionOf(words.slice(1));
  if (command === "usage") return usageActionOf(words.slice(1));
  if (others.length) return null;
  if (command === "bots") return first === undefined ? { kind: "bots" } : null;
  if (command !== "message" || first === undefined) return null;
  if (first === "list") return second === undefined ? { kind: "list" } : null;
  if (first === "cancel") return second !== undefined && /^[1-9]\d{0,14}$/.test(second) ? { kind: "cancel", message: Number(second) } : null;
  const to = first.split(",");
  if (to.includes("")) return null;
  return second === undefined ? { kind: "readText", to } : { kind: "message", to, text: second };
}

const deliveryText = ({ bot, state, reason }: CommandDelivery) => `${bot}: ${state}${reason === null ? "" : ` (${reason})`}`;

const firstWords = (text: string) => {
  const line = text.trim().replaceAll(/\s+/g, " ");
  return line.length > 60 ? `${line.slice(0, 60)}...` : line;
};

const messageText = ({ id, text, createdAtMilliseconds, deliveries }: CommandMessage) => `${id}  ${new Date(createdAtMilliseconds).toISOString()}  ${deliveries.map(deliveryText).join(", ")}  "${firstWords(text)}"`;

export function textOf(answer: CommandAnswer, words: readonly string[] = []): string {
  if (answer.kind === "usage" || answer.kind === "usageOfPeriod") return visible(usageText(answer, words));
  if (answer.kind === "cardStarted") return startText(answer);
  if (answer.kind === "refused") return visible(answer.reason);
  if (answer.kind === "saved") return `Message ${answer.message} is saved. ${answer.deliveries.map(deliveryText).join(", ")}`;
  if (answer.kind === "cancelled") return `Cancelled for ${answer.bots.join(", ")}.`;
  if (answer.kind === "messages") return answer.messages.map(messageText).join("\n") || "You sent no message.";
  if (answer.kind === "resultSaved") return resultText(answer);
  if (answer.kind === "notes" || "note" in answer) return visible(noteText(answer));
  if (answer.kind === "ownRooms" || answer.kind === "writtenInRoom" || answer.kind === "alreadyInRoom") return visible(roomText(answer));
  if (answer.kind !== "bots") return boardText(answer);
  return answer.bots.map(({ name, agent, description, isOn }) => `${name}  ${agent}  ${isOn ? "on" : "off"}${description && `  ${description}`}`).join("\n") || "There is no other bot in this project.";
}
