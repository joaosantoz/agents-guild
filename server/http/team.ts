import { type ArchiveAnswer, type BotWaitingAnswer, type BringBackAnswer, type BotLook, type BotLookAnswer, type BotLookRequest, type BotLeadAnswer, type BotLeadRequest, type BotOrdersAnswer, type BotView, botClasses, botColors, type CategoriesAnswer, type ChooseCategoryRequest, type CreatedAnswer, type NameCategoryRequest, type NewCategoryAnswer, type OrderCategoriesRequest, type NewBotAnswer, type NewBotRequest, type NewProjectRequest, type RemovalAnswer, type SeenAnswerRequest, type StopTurnAnswer, type FailedCopy, type TeamState } from "../../contract/team.ts";
import type { EmptyBoxRequest, NewMessageRequest, ReleasePairRequest, SavedMessageAnswer, SendAgainAnswer, SendAgainRequest } from "../../contract/queue.ts";
import type { ConversationHolder, OldConversationsAnswer, StartBotRequest } from "../../contract/old-conversations.ts";
import type { NotArchived, LeftOver, LiveTeam } from "../core/team/live.ts";
import type { TeamRestores } from "../core/team/restores.ts";
import type { SentAgain, TeamQueue } from "../core/team/team-queue.ts";
import { longestLine } from "../core/team/file-fields.ts";
import { failure, failures } from "./answers.ts";
import { attachedIn, imagesRefused } from "./images.ts";
import type { Answer, Route } from "./routes.ts";

type Fields = Readonly<Record<string, unknown>>;
export type Refusals<Kind extends string> = Readonly<Record<Kind, Answer>>;
type CreationRefusal = Exclude<Awaited<ReturnType<LiveTeam["create"]>>["kind"], "created">;
type CategoryResult = ReturnType<LiveTeam["createCategory" | "renameCategory" | "orderCategories" | "removeCategory" | "chooseCategory"]>;
type OpeningRefusal = Exclude<Awaited<ReturnType<LiveTeam["turnOn"]>>["kind"], "turnedOn">;

const mostReceivers = 100;
export const knownLooks = { classes: new Set<string>(botClasses), colors: new Set<string>(botColors) };
export const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const wholeNumber = /^[1-9]\d{0,14}$/;
const ordersShown = 5;
const longestTurn = 100;
const done: Answer = { status: 204 };
export const botNotFound = failure(404, "bot_not_found", "This bot doesn't exist anymore.");
export const projectNameTaken = failure(409, "project_name_taken", "Another project has this name.");
export const cardPrefixTaken = failure(409, "card_prefix_taken", "Another project has this prefix.");
const nameTaken = failure(409, "name_taken", "Another bot of this project has this name.");
const invalidName = failure(400, "invalid_name", "This name can't be used. It can have up to 50 characters, without spaces or signs that a command would read, and it can't be user, app, list or cancel.");
const nameOfUser = failure(409, "name_of_user", "This is the name that calls you, so a bot can't have it. The name is team.user in the configuration.");
const descriptionTooLong = failure(400, "description_too_long", "The description has more than 300 characters.");
const descriptionChanged = failure(409, "description_changed", "The description of this bot changed after the page showed it. Your text wasn't saved.");
const undoAnswers = {
  undone: done,
  notFound: failure(404, "change_not_found", "This change doesn't exist, or its bot was removed."),
  changed: failure(409, "change_not_newest", "The team changed after the page showed it. Nothing was undone."),
  categoryInUse: failure(409, "category_in_use", "This category has bots now, so its creation can't be undone. Remove it, or move them first."),
  leadCircle: failure(409, "lead_circle", "This bot now leads the lead of before, directly or through others, so the change can't be undone."),
} as const satisfies Readonly<Record<string, Answer>>;
const tooManyPinned = failure(409, "too_many_pinned", "3 bots are pinned. Unpin one first.");
const beingRemoved = failure(409, "being_removed", "This bot is being removed.");
const leadRefusals: Refusals<Exclude<ReturnType<LiveTeam["chooseLead"]>["kind"], "chosen">> = {
  notFound: botNotFound,
  beingRemoved,
  changed: failure(409, "lead_changed", "The lead of this bot changed after the page showed it."),
  leadNotFound: failure(409, "lead_not_found", "This lead isn't in the project of the bot anymore, is archived, or is being removed."),
  itself: failure(409, "lead_itself", "A bot can't lead itself."),
  circle: failure(409, "lead_circle", "This bot leads the one that you chose, directly or through others."),
};
export const terminalsUnavailable = failure(503, "terminals_unavailable", "The terminals didn't answer. Look at the state of the bot before you try again.");

export const modelChanging = failure(409, "model_changing", "The model of this bot is being changed. Wait for its end.");

export const botArchived = failure(409, "bot_archived", "This bot is archived. Bring it back first.");
const deliveryNotFound = failure(404, "delivery_not_found", "This message doesn't exist.");
const notTrying = failure(409, "not_trying", "This message isn't waiting for another try.");
const warningNotShown = failure(400, "warning_not_shown", "The first message may have arrived. The page must warn the user before it sends the message again.");
const sentAgainAnswers: Refusals<SentAgain> = {
  called: { status: 200, body: { kind: "called" } satisfies SendAgainAnswer },
  joinedWaitingCall: { status: 200, body: { kind: "joinedWaitingCall" } satisfies SendAgainAnswer },
  botArchived,
  notMember: failure(409, "not_member", "This bot isn't in the room anymore. The message was cancelled and wasn't sent again."),
  arrived: failure(409, "already_arrived", "The message had arrived, so it wasn't sent again."),
  notInDoubt: failure(409, "not_in_doubt", "This message isn't in doubt anymore, so it wasn't sent again."),
  unreadable: failure(503, "conversation_unreadable", "The conversations of this bot couldn't be read, so the app doesn't know if the message arrived. It wasn't sent again."),
};

export const creationRefusals: Refusals<CreationRefusal> = {
  projectNotFound: failure(404, "project_not_found", "This project doesn't exist."),
  nameTaken,
  invalidName,
  nameOfUser,
  descriptionTooLong,
  folderNotFound: failure(400, "folder_not_found", "This folder doesn't exist or can't be reached. Give its whole path."),
  folderOfTeam: failure(409, "folder_of_team", "The folder of the team keeps its database. Choose one outside it that doesn't contain it."),
  folderTaken: failure(409, "folder_taken", "Another bot has this folder."),
  folderOverlapsBot: failure(409, "folder_overlaps_bot", "This folder is inside the folder of another bot, or contains it."),
  folderOfRemovedBot: failure(409, "folder_of_removed_bot", "This was the folder of a removed bot, whose files are still there. Choose to reuse it, or another folder."),
  agentNotSupported: failure(400, "agent_not_supported", "This agent can't be in a team. For now, only Claude Code can."),
};

export const openingRefusals: Refusals<OpeningRefusal> = {
  notFound: botNotFound,
  modelChanging,
  alreadyOn: done,
  beingRemoved,
  botArchived,
  stillClosing: failure(409, "still_closing", "The last terminal of this bot is still closing. Try again in a moment."),
  agentNotConfigured: failure(409, "agent_not_configured", "The agent of this bot isn't in the configuration."),
  folderMissing: failure(409, "folder_missing", "The folder of this bot isn't there anymore, can't be reached, or became a link."),
  conversationUnreadable: failure(409, "conversation_unreadable", "The last conversation of this bot can't be read, so it wasn't opened."),
  conversationMissing: failure(409, "conversation_missing", "The conversation that was chosen for this bot isn't in its folder anymore. Choose another, or begin a new one."),
  conversationNotOffered: failure(409, "conversation_not_offered", "This bot is on, or a message already began to go to it, so it can't choose another conversation."),
  conversationNotChosen: failure(409, "conversation_not_chosen", "The folder of this bot has old conversations. Choose one, or begin a new one."),
  conversationNotFound: failure(404, "conversation_not_found", "This conversation isn't in the folder of this bot."),
  conversationOfBot: failure(409, "conversation_of_bot", "This conversation is of another bot."),
  conversationOpen: failure(409, "conversation_open", "This conversation is open in another program. Close it there first, because two programs in one conversation lose a part of it."),
  confirmationNeeded: failure(409, "confirmation_needed", "The app can't know if this conversation is open in another program. Close it there, and then confirm."),
  agentInFolder: failure(409, "agent_in_folder", "Another agent is open in the folder of this bot, inside it or in one that contains it."),
  oldTerminal: failure(409, "old_terminal", "The old terminal of this bot is still open, from before the copy was restored. Close it first."),
  nameInUse: failure(409, "name_in_use", "A terminal that isn't of this bot's session has its name."),
};

const archiveRefusals: Refusals<NotArchived> = {
  notFound: botNotFound,
  beingRemoved,
  modelChanging,
  stillClosing: openingRefusals.stillClosing,
  botIsOn: failure(409, "bot_is_on", "This bot is on. Turn it off first."),
  messageBeingSent: failure(409, "message_being_sent", "A message is being sent to this bot. Try again in a moment."),
  turnBeingRead: failure(409, "turn_being_read", "The app is still reading the last work of this bot. Try again in a moment."),
};

const fieldsOf = (body: unknown): Fields => (typeof body === "object" && body !== null ? { ...body } : {});
const nameOf = (value: unknown): string | null => (typeof value === "string" && value.trim() && value.length <= longestLine ? value : null);

function projectOf(body: unknown): NewProjectRequest | null {
  const fields = fieldsOf(body);
  const [name, cardPrefix] = [nameOf(fields.name), nameOf(fields.cardPrefix)];
  return name && cardPrefix ? { name, cardPrefix } : null;
}

const oneOf = <Name extends string>(names: readonly Name[], value: unknown): Name | null => names.find((name) => name === value) ?? null;

// Null when a name isn't in its list.
function chosenLookOf({ class: givenClass, color: givenColor }: Fields): Omit<BotLookRequest, "version"> | null {
  const [chosenClass, color] = [oneOf(botClasses, givenClass), oneOf(botColors, givenColor)];
  if ((givenClass !== undefined && !chosenClass) || (givenColor !== undefined && !color)) return null;
  return { ...(chosenClass && { class: chosenClass }), ...(color && { color }) };
}

function lookIn(body: unknown): BotLookRequest | null {
  const fields = fieldsOf(body);
  const look = chosenLookOf(fields);
  const { version } = fields;
  return look && Object.keys(look).length && Number.isSafeInteger(version) ? { version: Number(version), ...look } : null;
}

type LiveBot = ReturnType<LiveTeam["bots"]>[number];
function leadIn(body: unknown): BotLeadRequest | null {
  const [version, { lead }] = [versionIn(body), fieldsOf(body)];
  return version !== null && (lead === null || Number.isSafeInteger(lead)) ? { version, lead: lead === null ? null : Number(lead) } : null;
}

const knownLook = ({ class: savedClass, color }: Omit<LiveBot["look"], "version">): Omit<BotLook, "version"> => ({ class: oneOf(botClasses, savedClass), color: oneOf(botColors, color) });
const shownLooks = ({ look, lookChange }: LiveBot): Pick<BotView, "look" | "lookChange"> => ({ look: { version: look.version, ...knownLook(look) }, lookChange: lookChange && { ...lookChange, before: knownLook(lookChange.before) } });

function botOf(body: unknown): NewBotRequest | null {
  const fields = fieldsOf(body);
  const { project, name: givenName, agent, folder, description, reusesFolder } = fields;
  const [name, look] = [nameOf(givenName), chosenLookOf(fields)];
  if (!name || !look || !Number.isSafeInteger(project) || typeof agent !== "string" || typeof folder !== "string" || typeof description !== "string" || typeof reusesFolder !== "boolean") return null;
  return { project: Number(project), name, agent, folder, description, reusesFolder, ...look };
}

type NewMessage = Omit<NewMessageRequest, "files"> & { readonly files: readonly string[] };

function messageOf(body: unknown): NewMessage | null {
  const { request, project, to, text, quoted = null, images: givenImages, files: givenFiles } = fieldsOf(body);
  const attached = attachedIn(givenImages, givenFiles);
  if (typeof request !== "string" || !uuid.test(request) || !Number.isSafeInteger(project) || typeof text !== "string" || !attached) return null;
  if (!Array.isArray(to) || !to.length || to.length > mostReceivers || !to.every((bot) => Number.isSafeInteger(bot))) return null;
  if (quoted !== null && !(Number.isSafeInteger(quoted) && Number(quoted) > 0)) return null;
  return { request, project: Number(project), to, text, quoted: quoted === null ? null : Number(quoted), ...attached };
}

function boxOf(body: unknown): EmptyBoxRequest | null {
  const { address, createdAtMilliseconds, seen } = fieldsOf(body);
  return typeof address === "string" && typeof createdAtMilliseconds === "number" && typeof seen === "string" ? { address, createdAtMilliseconds, seen } : null;
}

function write(queue: TeamQueue, message: NewMessage): Answer {
  const result = queue.write(message);
  if (result.kind === "saved") return { status: 201, body: { message: result.message } satisfies SavedMessageAnswer };
  if (result.kind === "invalidText") return failure(400, "invalid_text", result.problem);
  if (result.kind === "quoteNotFound") return failure(404, "quote_not_found", "The quoted message isn't in the conversation of each of these bots.");
  if (result.kind === "imageRefused" || result.kind === "imagesNotSeen") return imagesRefused(result);
  if (result.kind === "botArchived") return botArchived;
  return result.kind === "botNotFound" ? failure(404, "bot_not_found", "One of these bots isn't in this project anymore.") : failure(409, "request_reused", "This request was already used for another message.");
}

export function withDetails(answer: Answer, details: Fields): Answer {
  const { error } = fieldsOf(answer.body);
  return { ...answer, body: { error: { ...fieldsOf(error), ...details } } };
}

function botRoute(action: string, answer: (id: number, body: unknown) => Answer | Promise<Answer>): Route {
  return {
    method: "POST",
    pattern: `/api/team/bots/:id/${action}`,
    answer: ({ parameters: { id = "" }, body }) => (wholeNumber.test(id) ? answer(Number(id), body) : botNotFound),
  };
}

function deliveryRoute(action: string, answer: (id: number, body: unknown) => Answer | Promise<Answer>): Route {
  return {
    method: "POST",
    pattern: `/api/team/deliveries/:id/${action}`,
    answer: ({ parameters: { id = "" }, body }) => (wholeNumber.test(id) ? answer(Number(id), body) : deliveryNotFound),
  };
}

const isWarned = (body: unknown): body is SendAgainRequest => fieldsOf(body)["mayArriveTwice"] === true;

function pairIn(body: unknown): ReleasePairRequest | null {
  const { other, heldAtMilliseconds } = fieldsOf(body);
  return Number.isSafeInteger(other) && typeof heldAtMilliseconds === "number" ? { other: Number(other), heldAtMilliseconds } : null;
}

function terminalIn(body: unknown): LeftOver | null {
  const { address, createdAtMilliseconds } = fieldsOf(body);
  return typeof address === "string" && typeof createdAtMilliseconds === "number" ? { address, createdAtMilliseconds } : null;
}

function seenIn(body: unknown): SeenAnswerRequest | null {
  const { atMilliseconds } = fieldsOf(body);
  return typeof atMilliseconds === "number" && Number.isSafeInteger(atMilliseconds) && atMilliseconds > 0 ? { atMilliseconds } : null;
}

// Null when the choice isn't valid. Without one, the bot opens as it would alone.
function choiceIn(body: unknown): StartBotRequest | undefined | null {
  const { conversation, isConfirmed } = fieldsOf(body);
  if (conversation === undefined && isConfirmed === undefined) return undefined;
  const isKnown = conversation === null || (typeof conversation === "string" && uuid.test(conversation));
  return isKnown && typeof isConfirmed === "boolean" ? { conversation, isConfirmed } : null;
}

async function offeredTo(team: LiveTeam, id: number): Promise<Answer> {
  const offered = await team.offerConversations(id);
  if (offered.kind === "offered") return { status: 200, body: { present: offered.present, ...offered.list } satisfies OldConversationsAnswer };
  return openingRefusals[offered.kind];
}

async function turnOn(team: LiveTeam, id: number, body: unknown): Promise<Answer> {
  const choice = choiceIn(body);
  if (choice === null) return failures.invalidBody;
  const result = await team.turnOn(id, choice).catch(() => null);
  if (!result) return terminalsUnavailable;
  if (result.kind === "turnedOn") return { status: 202 };
  if (result.kind === "conversationOpen") return withDetails(openingRefusals[result.kind], { process: result.process, folder: result.folder } satisfies ConversationHolder);
  if (result.kind === "conversationOfBot") return withDetails(openingRefusals[result.kind], { bot: result.bot });
  return "address" in result ? withDetails(openingRefusals[result.kind], { address: result.address }) : openingRefusals[result.kind];
}

export const categoryRefusals: Refusals<Exclude<CategoryResult["kind"], "saved">> = {
  notFound: failure(404, "category_not_found", "This category doesn't exist in this project anymore."),
  botNotFound,
  changed: failure(409, "categories_changed", "The categories of this project changed after the page showed them."),
  invalidName: failure(400, "invalid_category_name", "The name of a category can have up to 40 characters, without invisible ones."),
  nameTaken: failure(409, "category_name_taken", "Another category of this project has this name."),
  wrongOrder: failure(400, "wrong_order", "The order must have each category of the project once."),
};

const versionIn = (body: unknown): number | null => {
  const { version } = fieldsOf(body);
  return Number.isSafeInteger(version) ? Number(version) : null;
};

function namedCategoryIn(body: unknown): NameCategoryRequest | null {
  const [version, { name }] = [versionIn(body), fieldsOf(body)];
  return version !== null && typeof name === "string" ? { version, name } : null;
}

function orderIn(body: unknown): OrderCategoriesRequest | null {
  const [version, { order }] = [versionIn(body), fieldsOf(body)];
  return version !== null && Array.isArray(order) && order.every((id) => Number.isSafeInteger(id)) ? { version, order } : null;
}

function categoryChoiceIn(body: unknown): ChooseCategoryRequest | null {
  const [version, { category }] = [versionIn(body), fieldsOf(body)];
  return version !== null && (category === null || Number.isSafeInteger(category)) ? { version, category: category === null ? null : Number(category) } : null;
}

const categoriesAnswer = (result: CategoryResult): Answer =>
  result.kind === "saved" ? { status: 200, body: { version: result.version } satisfies CategoriesAnswer } : categoryRefusals[result.kind];

function categoryRoute(pattern: string, answer: (id: number, body: unknown) => Answer): Route {
  return { method: "POST", pattern, answer: ({ parameters: { id = "" }, body }) => (wholeNumber.test(id) ? answer(Number(id), body) : categoryRefusals.notFound) };
}

function categoryRoutes(team: LiveTeam): readonly Route[] {
  return [
    categoryRoute("/api/team/projects/:id/categories", (project, body) => {
      const request = namedCategoryIn(body);
      if (!request) return failures.invalidBody;
      const result = team.createCategory(project, request.version, request.name);
      return result.kind === "saved" ? { status: 201, body: { id: result.id, version: result.version } satisfies NewCategoryAnswer } : categoryRefusals[result.kind];
    }),
    categoryRoute("/api/team/projects/:id/categories/order", (project, body) => {
      const request = orderIn(body);
      return request ? categoriesAnswer(team.orderCategories(project, request.version, request.order)) : failures.invalidBody;
    }),
    categoryRoute("/api/team/categories/:id/rename", (category, body) => {
      const request = namedCategoryIn(body);
      return request ? categoriesAnswer(team.renameCategory(category, request.version, request.name)) : failures.invalidBody;
    }),
    categoryRoute("/api/team/categories/:id/remove", (category, body) => {
      const version = versionIn(body);
      return version === null ? failures.invalidBody : categoriesAnswer(team.removeCategory(category, version));
    }),
    botRoute("category", (bot, body) => {
      const request = categoryChoiceIn(body);
      return request ? categoriesAnswer(team.chooseCategory(bot, request.version, request.category)) : failures.invalidBody;
    }),
  ];
}

export function createTeamReader(id: string, team: LiveTeam, queue: Pick<TeamQueue, "view">, restores: Pick<TeamRestores, "list">, failedCopy: () => FailedCopy | null, isGuildClosed: () => boolean, agents: readonly string[], log: (text: string) => void): () => TeamState {
  let isFailing = false;
  return () => {
    try {
      const state: TeamState = { kind: "ready", id, projects: team.projects(), categories: team.categories(), categoryChanges: team.categoryChanges(), agents, bots: team.bots().map((bot) => ({ ...bot, ...shownLooks(bot) })), leftOver: team.leftOver(), queue: queue.view(), restores: restores.list(), failedCopy: failedCopy(), isGuildClosed: isGuildClosed() };
      isFailing = false;
      return state;
    } catch (error) {
      if (!isFailing) log(`The team can't be read: ${error instanceof Error ? error.message : "unknown error"}`);
      isFailing = true;
      return { kind: "unavailable" };
    }
  };
}

const projectNotFound = failure(404, "project_not_found", "This project doesn't exist.");

export function teamRoutes(team: LiveTeam, queue: TeamQueue): readonly Route[] {
  return [
    {
      method: "POST",
      pattern: "/api/team/projects",
      answer: ({ body }) => {
        const project = projectOf(body);
        if (!project) return failures.invalidBody;
        const result = team.createProject(project);
        if (result.kind === "created") return { status: 201, body: { id: result.id } satisfies CreatedAnswer };
        return result.kind === "nameTaken" ? projectNameTaken : cardPrefixTaken;
      },
    },
    {
      method: "POST",
      pattern: "/api/team/projects/:id/sends-during-work",
      answer: ({ parameters: { id = "" }, body }) => {
        const { isOn } = fieldsOf(body);
        if (typeof isOn !== "boolean") return failures.invalidBody;
        return wholeNumber.test(id) && team.setSendsDuringWork(Number(id), isOn) === "changed" ? { status: 204 } : projectNotFound;
      },
    },
    {
      method: "POST",
      pattern: "/api/team/bots",
      answer: async ({ body }) => {
        const bot = botOf(body);
        if (!bot) return failures.invalidBody;
        const result = await team.create(bot);
        return result.kind === "created" ? { status: 201, body: { id: result.id, instructions: result.instructions } satisfies NewBotAnswer } : creationRefusals[result.kind];
      },
    },
    botRoute("rename", (id, body) => {
      const name = nameOf(fieldsOf(body).name);
      return name ? { renamed: done, nameTaken, invalidName, nameOfUser, notFound: botNotFound }[team.rename(id, name)] : failures.invalidBody;
    }),
    botRoute("describe", (id, body) => {
      const { description, version = null } = fieldsOf(body);
      if (typeof description !== "string" || (version !== null && !Number.isSafeInteger(version))) return failures.invalidBody;
      return { described: done, descriptionTooLong, notFound: botNotFound, changed: descriptionChanged }[team.describe(id, description, version === null ? null : Number(version))];
    }),
    {
      method: "POST",
      pattern: "/api/team/changes/:id/undo",
      answer: ({ parameters: { id = "" }, body }) => {
        const version = versionIn(body);
        if (version === null) return failures.invalidBody;
        return wholeNumber.test(id) ? undoAnswers[team.undoChange(Number(id), version)] : undoAnswers.notFound;
      },
    },
    botRoute("look", (id, body) => {
      const request = lookIn(body);
      if (!request) return failures.invalidBody;
      const { version, ...look } = request;
      const result = team.chooseLook(id, version, look);
      if (result.kind === "chosen") return { status: 200, body: { version: result.version } satisfies BotLookAnswer };
      return result.kind === "notFound" ? botNotFound : failure(409, "look_changed", "The class or the color of this bot changed after the page showed it.");
    }),
    botRoute("lead", (id, body) => {
      const request = leadIn(body);
      if (!request) return failures.invalidBody;
      const result = team.chooseLead(id, request.version, request.lead);
      return result.kind === "chosen" ? { status: 200, body: { version: result.version } satisfies BotLeadAnswer } : leadRefusals[result.kind];
    }),
    botRoute("pin", (id) => ({ pinned: done, tooManyPinned, beingRemoved, botArchived, notFound: botNotFound })[team.pin(id)]),
    botRoute("unpin", (id) => ({ unpinned: done, notFound: botNotFound })[team.unpin(id)]),
    ...categoryRoutes(team),
    botRoute("seen", (id, body) => {
      const seen = seenIn(body);
      return seen ? { seen: done, notFound: botNotFound }[team.see(id, seen.atMilliseconds)] : failures.invalidBody;
    }),
    botRoute("start", (id, body) => turnOn(team, id, body)),
    {
      method: "GET",
      pattern: "/api/team/bots/:id/old-conversations",
      answer: ({ parameters: { id = "" } }) => (wholeNumber.test(id) ? offeredTo(team, Number(id)) : botNotFound),
    },
    botRoute("stop", async (id) => ({ turnedOff: { status: 202 }, notFound: botNotFound, beingRemoved, modelChanging })[await team.turnOff(id)]),
    botRoute("stop-turn", async (id, body) => {
      const { turn } = fieldsOf(body);
      if (typeof turn !== "string" || !turn || turn.length > longestTurn) return failures.invalidBody;
      const kind = await team.stopTurn(id, turn);
      if (kind === "notFound") return botNotFound;
      if (kind === "notOffered") return failure(409, "stop_not_offered", "This bot can't be stopped now. It has a question open, or its program has no safe Stop. Nothing was pressed.");
      return kind === "notRead" ? failure(503, "terminals_unavailable", "The terminal of this bot couldn't be read. Nothing was pressed.") : { status: 200, body: { kind } satisfies StopTurnAnswer };
    }),
    botRoute("keep-off", (id, body) => {
      const { order } = fieldsOf(body);
      if (!Number.isSafeInteger(order) || Number(order) < 1) return failures.invalidBody;
      return { kept: done, notFound: botNotFound, beingRemoved, changed: failure(409, "bot_changed", "This bot changed after the page showed it. Look at it again.") }[team.keepOff(id, Number(order))];
    }),
    {
      method: "GET",
      pattern: "/api/team/bots/:id/orders",
      answer: ({ parameters: { id = "" } }) => {
        const orders = wholeNumber.test(id) ? team.ordersOf(Number(id), ordersShown) : null;
        return orders ? { status: 200, body: { orders } satisfies BotOrdersAnswer } : botNotFound;
      },
    },
    {
      method: "GET",
      pattern: "/api/team/bots/:id/waiting",
      answer: ({ parameters: { id = "" } }) => {
        const waiting = wholeNumber.test(id) ? team.waitingOf(Number(id)) : null;
        return waiting ? { status: 200, body: waiting satisfies BotWaitingAnswer } : botNotFound;
      },
    },
    botRoute("archive", async (id) => {
      const result = await team.archive(id);
      if (result.kind === "archived") return { status: 200, body: { ended: result.ended } satisfies ArchiveAnswer };
      return result.kind === "alreadyArchived" ? { status: 200, body: { ended: null } satisfies ArchiveAnswer } : archiveRefusals[result.kind];
    }),
    botRoute("bring-back", async (id) => {
      const result = await team.bringBack(id);
      return result.kind === "notFound" ? botNotFound : { status: 200, body: { messagesOfUser: result.messagesOfUser } satisfies BringBackAnswer };
    }),
    botRoute("remove", async (id) => {
      const result = await team.remove(id).catch(() => null);
      if (!result) return terminalsUnavailable;
      if (result === "modelChanging") return modelChanging;
      if (typeof result === "object") return withDetails(openingRefusals[result.kind], { address: result.address });
      return result === "notFound" ? botNotFound : { status: 202, body: { isRemoved: result === "removed" } satisfies RemovalAnswer };
    }),
    botRoute("box-is-empty", (id, body) => {
      const box = boxOf(body);
      if (!box) return failures.invalidBody;
      return queue.emptyBox(id, box) === "emptied" ? done : failure(409, "box_changed", "This terminal changed after the page showed it. Look at it again.");
    }),
    botRoute("close-old-terminal", async (id, body) => {
      const terminal = terminalIn(body);
      if (!terminal) return failures.invalidBody;
      const result = await team.closeOldTerminal(id, terminal).catch(() => null);
      return result ? { closed: done, notFound: botNotFound, notOldTerminal: failure(409, "not_old_terminal", "This terminal closed or changed after the page showed it. Look at it again.") }[result] : terminalsUnavailable;
    }),
    {
      method: "POST",
      pattern: "/api/team/messages",
      answer: ({ body }) => {
        const message = messageOf(body);
        return message ? write(queue, message) : failures.invalidBody;
      },
    },
    deliveryRoute("cancel", (id) => (queue.cancel(id) ? done : failure(409, "not_cancelled", "This message isn't waiting anymore, so it can't be cancelled."))),
    deliveryRoute("send-again", async (id, body) => (isWarned(body) ? sentAgainAnswers[await queue.sendAgain(id)] : warningNotShown)),
    deliveryRoute("try-now", (id) => (queue.tryNow(id) ? done : notTrying)),
    deliveryRoute("give-up", (id) => (queue.giveUp(id) ? done : notTrying)),
    botRoute("go-on", (id, body) => {
      const { lastFailureAtMilliseconds } = fieldsOf(body);
      if (typeof lastFailureAtMilliseconds !== "number") return failures.invalidBody;
      return queue.goOnWith(id, lastFailureAtMilliseconds) ? done : failure(409, "bot_changed", "This bot changed after the page showed it. Look at it again.");
    }),
    botRoute("release-pair", (id, body) => {
      const pair = pairIn(body);
      if (!pair) return failures.invalidBody;
      return queue.releasePair(id, pair) ? done : failure(409, "pair_not_held", "These two bots aren't held anymore, or were held again after the page showed it.");
    }),
    { method: "POST", pattern: "/api/team/pause", answer: () => (queue.pause(), done) },
    { method: "POST", pattern: "/api/team/go-on", answer: () => (queue.goOn(), done) },
    {
      method: "POST",
      pattern: "/api/team/left-over/close",
      answer: async ({ body }) => {
        const terminal = terminalIn(body);
        if (!terminal) return failures.invalidBody;
        const result = await team.closeLeftOver(terminal).catch(() => null);
        if (!result) return terminalsUnavailable;
        return result === "closed" ? done : failure(409, "not_left_over", "This terminal isn't left over from this team.");
      },
    },
  ];
}
