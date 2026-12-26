import { once } from "node:events";
import { request } from "node:http";
import { buffer, text } from "node:stream/consumers";
import { type CommandAction, type CommandAnswer, commandPath, type CommandRequest } from "../../contract/command.ts";
import { answerIn } from "./answer.ts";
import { askPermission } from "./permission.ts";
import { boardUsage } from "./board-words.ts";
import { guild } from "./path.ts";
import { resultUsage } from "./result-words.ts";
import { pullRequestUsage } from "./pull-request-words.ts";
import { startUsage } from "./start-words.ts";
import { teamUsage } from "./team-words.ts";
import { usageUsage } from "./usage-words.ts";
import { actionOf, type Asked, textOf, usage } from "./words.ts";

const timeLimit = 60_000;
const codes = { refused: 1, wrongUse: 2, unknown: 3 };

const notUtf8 = "The text isn't in UTF-8. Nothing was sent.";

class Ending extends Error {
  readonly code: number;

  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

const usages: Readonly<Record<string, string>> = { board: boardUsage, card: `${resultUsage}\n${startUsage}\n${pullRequestUsage}`, team: teamUsage, usage: usageUsage };
const usageOf = (command = ""): string => `Here, guild is ${guild}\n${Object.hasOwn(usages, command) ? (usages[command] ?? usage) : usage}`;

async function textFromInput(help: string): Promise<string> {
  if (process.stdin.isTTY) throw new Ending(codes.wrongUse, help);
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await buffer(process.stdin));
  } catch {
    throw new Ending(codes.wrongUse, notUtf8);
  }
}

async function neededText(help: string): Promise<string> {
  const given = await textFromInput(help);
  if (given === "") throw new Ending(codes.wrongUse, `There was no text in the file. Nothing was sent.\n${help}`);
  return given;
}

// A note is one line, and a file ends with a line break.
async function noteFromInput(note: number | null): Promise<CommandAction> {
  const given = (await neededText(usageOf())).replace(/\r?\n$/, "");
  return note === null ? { kind: "addNote", text: given } : { kind: "editNote", note, text: given };
}

async function complete(asked: Asked): Promise<CommandAction> {
  if (JSON.stringify(asked).includes("\ufffd")) throw new Ending(codes.wrongUse, notUtf8);
  if (asked.kind === "readText") return { kind: "message", to: asked.to, text: await neededText(usageOf()) };
  if (asked.kind === "readRoomText") return { ...asked, kind: "writeInRoom", text: await neededText(usageOf()) };
  if (asked.kind === "readNoteText") return noteFromInput(asked.note);
  if (asked.kind !== "board" && asked.kind !== "result") return asked;
  if (asked.fieldFromInput === null) return asked.action;
  const help = usageOf(asked.kind === "board" ? "board" : "card");
  const canBeEmpty = asked.fieldFromInput === "details" || asked.fieldFromInput === "doneWhen";
  return { ...asked.action, [asked.fieldFromInput]: await (canBeEmpty ? textFromInput(help) : neededText(help)) };
}

const isNotListening = (error: unknown) => error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ECONNREFUSED");

const cardDoubt = `The change may have been saved. To know, run: ${guild} board show CARD`;

const epicDoubt = `The change may have been saved. To know, run: ${guild} board epics`;

const doubts: Readonly<Record<CommandAction["kind"], string>> = {
  message: `The message may have been saved. Before you write it again, run: ${guild} message list`,
  cancel: `The message may have been cancelled. To know, run: ${guild} message list`,
  bots: "Try again.",
  list: "Try again.",
  listOfUser: "Try again.",
  recordApproval: cardDoubt,
  listCards: "Try again.",
  showCard: "Try again.",
  createCard: `The card may have been created. Before you create it again, run: ${guild} board list --newest`,
  commentCard: `The comment may have been saved. Before you write it again, run: ${guild} board show CARD`,
  tellPullRequest: cardDoubt,
  editCard: cardDoubt,
  moveCard: cardDoubt,
  orderCard: cardDoubt,
  assignCard: cardDoubt,
  approveCard: cardDoubt,
  unapproveCard: cardDoubt,
  listEpics: "Try again.",
  createEpic: epicDoubt,
  renameEpic: epicDoubt,
  removeEpic: epicDoubt,
  putInEpic: cardDoubt,
  startCard: `The card may have been started. Before you start it again, run: ${guild} board show CARD`,
  startBot: `The bot may have been started. To know, run: ${guild} bots`,
  stopBot: `The bot may have been stopped. To know, run: ${guild} bots`,
  showModels: "Try again.",
  changeModel: `The change may have been saved. To know, run: ${guild} models BOT`,
  showTeam: "Try again.",
  describeBot: `The description may have been saved. To know, run: ${guild} team show`,
  chooseLook: `The look may have been saved. To know, run: ${guild} team show`,
  changeCategories: `The categories may have been changed. To know, run: ${guild} team show`,
  giveResult: "The result may have been saved. It is safe to run the same command again.",
  readUsage: "Try again.",
  listNotes: "Try again.",
  addNote: "The note may have been saved. It is safe to run the same command again.",
  listRooms: "Try again.",
  writeInRoom: "The message may have been saved. It is safe to run the same command again.",
  listRemovedNotes: "Try again.",
  editNote: "The note may have been edited. It is safe to run the same command again.",
  restoreNote: "The note may be back. It is safe to run the same command again.",
  removeNote: "The note may have been removed. It is safe to run the same command again.",
};

// A server of another version can refuse the request without a reason.
const refusalIn = (body: string): CommandAnswer => (body ? answerIn(body) : { kind: "refused", reason: "The server of the team has another version, and refused the command. Nothing was saved. Try again after the user starts it again." });

const withoutAnswer = ({ kind }: CommandAction) => new Ending(codes.unknown, `The server of the team didn't answer. ${doubts[kind]}`);

async function ask(socketPath: string, action: CommandAction): Promise<CommandAnswer> {
  const sent = request({ socketPath, path: commandPath, method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(timeLimit) });
  sent.on("error", () => undefined);
  try {
    const answered = once(sent, "response");
    sent.end(JSON.stringify({ action } satisfies CommandRequest));
    const [response] = await answered;
    const body = await text(response);
    if (response.statusCode === 400) return refusalIn(body);
    if (response.statusCode !== 200) throw new Error("unexpected answer");
    return answerIn(body);
  } catch (error) {
    throw isNotListening(error) ? new Ending(codes.unknown, "The server of the team isn't running. Nothing was sent.") : withoutAnswer(action);
  }
}

// Null when the text needs something that the answer doesn't have.
function shownOf(answer: CommandAnswer, words: readonly string[]): string | null {
  try {
    return textOf(answer, words);
  } catch {
    return null;
  }
}

async function run([socketPath = "", _guild, ...words]: readonly string[]): Promise<void> {
  if (words.length === 1 && words[0] === "permission") return askPermission(socketPath);
  const asked = actionOf(words);
  if (!asked) throw new Ending(codes.wrongUse, usageOf(words[0]));
  const action = await complete(asked);
  const answer = await ask(socketPath, action);
  const isRefusal = answer.kind === "refused" || answer.kind === "stale";
  const shown = shownOf(answer, isRefusal ? [] : words);
  if (shown === null) throw withoutAnswer(action);
  if (isRefusal) throw new Ending(codes.refused, shown);
  console.log(shown);
}

await run(process.argv.slice(2)).catch((error: unknown) => {
  if (!(error instanceof Ending)) throw error;
  console.error(error.message.trimEnd());
  process.exitCode = error.code;
});
