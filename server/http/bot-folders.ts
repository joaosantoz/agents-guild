import { type ChangeFolderRequest, type ConversationAfterMove, type LookAtFolderAnswer, type LookAtFolderRequest, type LostFolder, mostOtherFolders, type OtherFolderRequest } from "../../contract/bot-folder.ts";
import type { BotFolders, FolderProblem, LostFolder as SeenLost } from "../core/team/bot-folders.ts";
import { failure, failures } from "./answers.ts";
import type { Answer, Route } from "./routes.ts";
import { botNotFound, creationRefusals, modelChanging, openingRefusals, type Refusals, terminalsUnavailable, wholeNumber, withDetails } from "./team.ts";

const longestPath = 4096;
const afters: readonly ConversationAfterMove[] = ["goesOn", "choose", "beginsNew", "none", "unknown"];
const folderChanged = failure(409, "folder_changed", "What the page showed about this change isn't true anymore. Nothing was changed. Look at it again.");

const refusals: Refusals<FolderProblem["kind"]> = {
  notFound: botNotFound,
  beingRemoved: openingRefusals.beingRemoved,
  botIsOn: failure(409, "bot_is_on", "This bot is on. Turn it off before you change its folder."),
  stillClosing: openingRefusals.stillClosing,
  modelChanging,
  messageBeingSent: failure(409, "message_being_sent", "A message is being sent to this bot. Try again in a moment."),
  turnBeingRead: failure(409, "turn_being_read", "The last turn of this bot is still being read. Try again in a moment."),
  sameFolder: failure(409, "same_folder", "This bot already has this folder."),
  folderNotFound: creationRefusals.folderNotFound,
  folderOfTeam: creationRefusals.folderOfTeam,
  folderTaken: creationRefusals.folderTaken,
  folderOverlapsBot: creationRefusals.folderOverlapsBot,
  folderOfRemovedBot: creationRefusals.folderOfRemovedBot,
  oldTerminal: openingRefusals.oldTerminal,
  conversationOpen: openingRefusals.conversationOpen,
};

const refusalTo = (problem: FolderProblem): Answer =>
  problem.kind === "conversationOpen" ? withDetails(refusals.conversationOpen, { process: problem.process, folder: problem.folder }) : refusals[problem.kind];

const fieldsOf = (body: unknown): Readonly<Record<string, unknown>> => (typeof body === "object" && body !== null ? { ...body } : {});
const isPath = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= longestPath && !value.includes("\0");

function lookIn(body: unknown): LookAtFolderRequest | null {
  const { folder, reusesFolder } = fieldsOf(body);
  return isPath(folder) && typeof reusesFolder === "boolean" ? { folder, reusesFolder } : null;
}

function otherIn(value: unknown): OtherFolderRequest | null {
  const { bot, folder, from, conversation } = fieldsOf(value);
  const after = afters.find((one) => one === conversation);
  return Number.isSafeInteger(bot) && Number(bot) > 0 && isPath(folder) && isPath(from) && after ? { bot: Number(bot), folder, from, conversation: after } : null;
}

function changeIn(body: unknown): ChangeFolderRequest | null {
  const look = lookIn(body);
  const { from, conversation, others } = fieldsOf(body);
  const after = afters.find((one) => one === conversation);
  if (!look || !after || !isPath(from) || !Array.isArray(others) || others.length > mostOtherFolders) return null;
  const read = others.map(otherIn);
  return read.every((other) => other !== null) ? { ...look, from, conversation: after, others: read } : null;
}

const areDifferent = (bots: readonly number[]): boolean => new Set(bots).size === bots.length;

const textsIn = (answer: Answer) => {
  const { code, message } = fieldsOf(fieldsOf(answer.body)["error"]);
  return { code: String(code), message: String(message) };
};

function lostOf({ bot, from, folder, look }: SeenLost): LostFolder {
  if (look.kind !== "possible") return { bot, from, folder, problem: textsIn(refusalTo(look)) };
  const { conversation, checks, hasInstructions } = look;
  return { bot, from, folder, conversation, checks, hasInstructions, problem: null };
}

function route(pattern: string, answer: (bot: number, body: unknown) => Promise<Answer> | Answer): Route {
  return { method: "POST", pattern, answer: ({ parameters: { id = "" }, body }) => (wholeNumber.test(id) ? answer(Number(id), body) : botNotFound) };
}

// Only the page has these routes. No command of a bot changes a folder.
export function botFolderRoutes(folders: BotFolders): readonly Route[] {
  return [
    route("/api/team/bots/:id/folder/look", async (bot, body) => {
      const request = lookIn(body);
      if (!request) return failures.invalidBody;
      const look = await folders.look({ bot, ...request }).catch(() => null);
      if (!look) return terminalsUnavailable;
      if (look.kind !== "possible") return refusalTo(look);
      const { folder, isPresentThere, conversation, checks, hasInstructions, others } = look;
      return { status: 200, body: { folder, isPresentThere, conversation, checks, hasInstructions, others: others && { ...others, bots: others.bots.map(lostOf) } } satisfies LookAtFolderAnswer };
    }),
    route("/api/team/bots/:id/folder", async (bot, body) => {
      const request = changeIn(body);
      if (!request || !areDifferent([bot, ...request.others.map((other) => other.bot)])) return failures.invalidBody;
      const result = await folders.change({ bot, ...request }).catch(() => null);
      if (!result) return terminalsUnavailable;
      if (result.kind === "changed") return { status: 204 };
      return withDetails(result.kind === "folderChanged" ? folderChanged : refusalTo(result), { bot: result.bot });
    }),
  ];
}
