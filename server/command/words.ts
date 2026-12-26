import { type AskedOnBoard, boardActionOf, boardText, visible } from "./board-words.ts";
import { type AskedResult, resultActionOf, resultText } from "./result-words.ts";
import { startActionOf, startText } from "./start-words.ts";
import { pullRequestActionOf } from "./pull-request-words.ts";
import { startBotActionOf, startBotText, stopActionOf, stopText } from "./stop-words.ts";
import { modelActionOf, modelText } from "./model-words.ts";
import { teamActionOf, teamText } from "./team-words.ts";
import { type AskedNote, noteActionOf, noteText } from "./note-words.ts";
import { inputRule, isFromInput } from "./input.ts";
import { type AskedInRoom, roomActionOf, roomText } from "./room-words.ts";
import { usageActionOf, usageText } from "./usage-words.ts";
import type { CommandAction, CommandAnswer, CommandDelivery, CommandMessage } from "../../contract/command.ts";

export const usage = `Usage:
  guild bots
  guild message BOT[,BOT...] "TEXT"
  guild message BOT[,BOT...] < FILE
  guild message list
  guild message from-user [--room ROOM]
  guild message cancel MESSAGE
  guild room list
  guild room write ROOM "TEXT" [--in-room] [--after MESSAGE]
  guild room write ROOM [--in-room] [--after MESSAGE] < FILE
  guild note list [--after NOTE]
  guild note add "TEXT"
  guild note edit NOTE "TEXT"
  guild note remove NOTE
  guild note list --removed   (shows the last notes that bots removed)
  guild note restore NOTE     (shows again to every bot a note that a bot removed)
  guild usage             (shows the tokens of the bots and the limits. More: guild usage --help)
  guild start BOT
  guild stop BOT --reason "TEXT"
  guild models BOT        (shows the models that BOT can use, the one in use and its last change)
  guild model BOT --model MODEL --effort EFFORT --reason "TEXT" [--replaces-user]
  guild team              (shows how to read and change the descriptions, the looks and the categories of the bots)
  guild board             (shows how to use the board)
  guild card              (shows how to give the result of a card, how to start one, and how to tell a pull request)

${inputRule}
`;

type AskedMessage = CommandAction | AskedInRoom | AskedNote | { readonly kind: "readText"; readonly to: readonly string[] };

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
    const pullRequest = pullRequestActionOf(words.slice(1));
    if (pullRequest) return pullRequest;
    const asked = resultActionOf(words.slice(1));
    return asked && { kind: "result", ...asked };
  }
  if (command === "note") return noteActionOf(words.slice(1));
  if (command === "room") return roomActionOf(words.slice(1));
  if (command === "usage") return usageActionOf(words.slice(1));
  if (command === "start") return startBotActionOf(words.slice(1));
  if (command === "model" || command === "models") return modelActionOf(words);
  if (command === "team") return teamActionOf(words.slice(1));
  if (command === "stop") return stopActionOf(words.slice(1));
  if (command === "message" && first === "from-user") return fromUserOf(words.slice(2));
  if (others.length) return null;
  if (command === "bots") return first === undefined ? { kind: "bots" } : null;
  if (command !== "message" || first === undefined) return null;
  if (first === "list") return second === undefined ? { kind: "list" } : null;
  if (first === "cancel") return second !== undefined && /^[1-9]\d{0,14}$/.test(second) ? { kind: "cancel", message: Number(second) } : null;
  const to = first.split(",");
  if (to.includes("")) return null;
  return isFromInput(second) ? { kind: "readText", to } : { kind: "message", to, text: second ?? "" };
}

function fromUserOf([option, room, ...others]: readonly string[]): { readonly kind: "listOfUser"; readonly room: string | null } | null {
  if (option === undefined) return { kind: "listOfUser", room: null };
  return option === "--room" && room !== undefined && others.length === 0 ? { kind: "listOfUser", room } : null;
}

const deliveryText = ({ bot, state, reason }: CommandDelivery) => `${bot}: ${state}${reason === null ? "" : ` (${reason})`}`;

const characters = new Intl.Segmenter("en", { granularity: "grapheme" });

const firstWords = (text: string) => {
  const line = text.trim().replaceAll(/\s+/g, " ");
  const start = [...characters.segment(line.slice(0, 2000))].slice(0, 60).map(({ segment }) => segment).join("");
  return start.length < line.length ? `${start}...` : line;
};

const messageText = ({ id, text, createdAtMilliseconds, deliveries }: CommandMessage) => `${id}  ${new Date(createdAtMilliseconds).toISOString()}  ${deliveries.map(deliveryText).join(", ")}  "${firstWords(text)}"`;

const messageOfUser = ({ id, text, createdAtMilliseconds, isInThread }: Extract<CommandAnswer, { readonly kind: "messagesOfUser" }>["messages"][number]) =>
  `${id}  ${new Date(createdAtMilliseconds).toISOString()}${isInThread ? "  in a thread" : ""}  "${firstWords(text)}"`;

export function textOf(answer: CommandAnswer, words: readonly string[] = []): string {
  if (answer.kind === "usage" || answer.kind === "usageOfPeriod") return visible(usageText(answer, words));
  if (answer.kind === "cardStarted") return startText(answer);
  if (answer.kind === "botStarted") return startBotText(answer);
  if (answer.kind === "botStopped") return stopText(answer);
  if (answer.kind === "models" || answer.kind === "modelAsked") return visible(modelText(answer));
  if (answer.kind === "team" || answer.kind === "botDescribed" || answer.kind === "lookChosen" || answer.kind === "categoriesChanged") return visible(teamText(answer));
  if (answer.kind === "refused") return visible(answer.reason);
  if (answer.kind === "saved") return `Message ${answer.message} is saved. ${answer.deliveries.map(deliveryText).join(", ")}`;
  if (answer.kind === "cancelled") return `Cancelled for ${answer.bots.join(", ")}.`;
  if (answer.kind === "messages") return visible(answer.messages.map(messageText).join("\n") || "You sent no message.");
  if (answer.kind === "messagesOfUser") return visible(answer.messages.map(messageOfUser).join("\n") || "There is no message of the user here.");
  if (answer.kind === "resultSaved") return resultText(answer);
  if (answer.kind === "notes" || answer.kind === "removedNotes" || "note" in answer) return visible(noteText(answer));
  if (answer.kind === "ownRooms" || answer.kind === "writtenInRoom" || answer.kind === "alreadyInRoom") return visible(roomText(answer));
  if (answer.kind !== "bots") return boardText(answer);
  return answer.bots.map(({ name, agent, description, isOn, note }) => `${name}  ${agent}  ${isOn ? "on" : "off"}${note ? ` (${note})` : ""}${description && `  ${description}`}`).join("\n") || "There is no other bot in this project.";
}
