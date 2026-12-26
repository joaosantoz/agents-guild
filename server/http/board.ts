import { botArchived } from "./team.ts";
import type { BoardListAnswer, EpicAnswer, FilteredDoneAnswer, CardLabelsAnswer, CardAnswer, ChangedCardAnswer, StaleCardAnswer } from "../../contract/board.ts";
import { cardFilter, type Filter, longestFilterText } from "../../contract/board-filter.ts";
import { type BoardPage, cardKinds, type CardKey, type CardRequest, type EpicRequest, type LineKey, places, priorities, changeSources } from "../core/team/board-page.ts";
import { failure, failures } from "./answers.ts";
import type { Answer, Route } from "./routes.ts";

type Fields = Readonly<Record<string, unknown>>;
type Refusal = Exclude<ReturnType<BoardPage["change"]> | ReturnType<BoardPage["create"]> | ReturnType<BoardPage["comment"]> | ReturnType<BoardPage["changeEpic"]> | ReturnType<BoardPage["putInEpic"]> | ReturnType<BoardPage["start"]> | ReturnType<BoardPage["cancel"]> | ReturnType<BoardPage["answer"]>, { readonly kind: "started" | "cancelled" | "answered" | "changed" | "created" | "commented" | "epicChanged" | "epicUnchanged" }>;

const doneShownFirst = 20;
const mostLabels = 100;
const rememberedRequests = 1000;
const longestIdentifier = 100;
const done: Answer = { status: 204 };
const projectNotFound = failure(404, "project_not_found", "This project doesn't exist.");
const cardNotFound = failure(404, "card_not_found", "This card isn't on the board anymore.");
const botNotFound = failure(404, "bot_not_found", "This bot isn't in the project.");
const epicNotFound = failure(404, "epic_not_found", "This epic isn't on the board anymore.");
const filterRefused = failure(400, "filter_refused", "This filter isn't one of the board, or its text is too long.");
const requestReused = failure(409, "request_reused", "This request was already used for another card, comment or epic.");

const fields = { title: "title", details: "details", doneWhen: '"done when"', comment: "comment", reason: "reason", epicName: "name of the epic", result: "text of the result", answer: "answer" } as const;
const problems = { empty: "is empty", tooLong: "is too long", invisibleCharacter: "has an invisible character", controlCharacter: "has a control character" } as const;

const refusals: Readonly<Record<Exclude<Refusal["kind"], "stale" | "unchanged" | "textRefused" | "runOpen">, Answer>> = {
  callerNotFound: failures.unexpected,
  projectNotFound,
  cardNotFound,
  botNotFound,
  botArchived,
  botBeingRemoved: failure(409, "bot_being_removed", "This bot is being removed."),
  epicNotFound,
  epicNameTaken: failure(409, "epic_name_taken", "This project already has an epic with this name."),
  notApproved: failure(409, "not_approved", "This card isn't approved."),
  notWaiting: failure(409, "not_waiting", "This approval doesn't wait for you anymore."),
  notInColumn: failure(409, "not_in_column", "The card to put it before isn't in that column anymore."),
  notYourCard: failure(403, "not_your_card", "Only its bot can change this card."),
  onlyUser: failure(403, "only_user", "Only the user can do this."),
  onlyManager: failure(403, "only_manager", "Only who manages the board can do this."),
  ownIdea: failure(403, "own_idea", "A bot doesn't approve its own idea."),
  approvedByUser: failure(403, "approved_by_user", "The user approved this card."),
  hasCheck: failure(403, "card_has_check", "Only the user moves a card with a Check to Done."),
  cardFixed: failure(409, "card_fixed", "This card is fixed in its place."),
  noBot: failure(409, "no_bot", "Choose a bot for this card first."),
  checkChanged: failure(409, "check_changed", "The Check of this card changed since you read it."),
  checkNotConfirmed: failure(409, "check_not_confirmed", "Confirm the Check of this card first."),
  cardTooLong: failure(409, "card_too_long", "The card is too long for one message, even without its comments."),
  requestReused,
  runNotFound: failure(404, "run_not_found", "This card has no such run."),
  runNotWaiting: failure(409, "run_not_waiting", "The message already left the queue, so it can't be cancelled here."),
  questionClosed: failure(409, "question_closed", "This question isn't open anymore."),
  resultWaits: failure(409, "result_waits", "The bot has given a newer result, which counts when its turn ends."),
  overFixedCard: failure(409, "over_fixed_card", "A card doesn't pass a fixed one."),
};

function refusalOf(refusal: Refusal): Answer {
  if (refusal.kind === "textRefused") return failure(400, "text_refused", `The ${fields[refusal.field]} ${problems[refusal.problem]}.`);
  if (refusal.kind === "runOpen") return refusal.canCancel ? failure(409, "run_waiting", "This card was started and still waits. Cancel it first.") : failure(409, "run_open", "The bot of this card hasn't finished with it.");
  if (refusal.kind === "stale") return { status: 409, body: { error: { code: "stale", message: "This card changed since you read it." }, card: refusal.card } satisfies StaleCardAnswer };
  if (refusal.kind === "unchanged") return { status: 200, body: { card: refusal.card } satisfies ChangedCardAnswer };
  return refusals[refusal.kind];
}

const fieldsOf = (body: unknown): Fields => (typeof body === "object" && body !== null ? { ...body } : {});
const numberIn = (text: string): number | null => (/^[1-9]\d{0,14}$/.test(text) ? Number(text) : null);
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const isText = (value: unknown): value is string => typeof value === "string";
// The database takes only identifiers of this length.
const isIdentifier = (value: unknown): value is string => isText(value) && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
const isOneOf = <Known extends string>(known: readonly Known[], value: unknown): value is Known => known.some((item) => item === value);
const isOrNull = <Value>(is: (value: unknown) => value is Value, value: unknown): value is Value | null => value === null || is(value);
const isPriority = (value: unknown) => isOneOf(priorities, value);
const isCardKind = (value: unknown) => isOneOf(cardKinds, value);
const isOptional = <Value>(is: (value: unknown) => value is Value, value: unknown): value is Value | undefined => value === undefined || is(value);

const optionIn = (value: string): number | "any" | "none" | null => (value === "any" || value === "none" ? value : numberIn(value));

function filterIn(query: URLSearchParams): Filter | null {
  const [text, bot, epic, priority] = [query.get("text") ?? "", optionIn(query.get("bot") ?? "any"), optionIn(query.get("epic") ?? "any"), query.get("priority") ?? "any"];
  if (text.length > longestFilterText || bot === null || epic === null || !(priority === "any" || isOneOf(priorities, priority))) return null;
  return { text, bot, epic, priority };
}

function editOf({ title, details, doneWhen, priority, cardKind }: Fields): CardRequest | null {
  if (!isOptional(isText, title) || !isOptional(isText, details) || !isOptional(isText, doneWhen)) return null;
  if (priority !== undefined && !isOrNull(isPriority, priority)) return null;
  if (cardKind !== undefined && !isOrNull(isCardKind, cardKind)) return null;
  return { kind: "edit", ...(title !== undefined && { title }), ...(details !== undefined && { details }), ...(doneWhen !== undefined && { doneWhen }), ...(priority !== undefined && { priority }), ...(cardKind !== undefined && { cardKind }) };
}

function lastLineOf(value: unknown): LineKey | null {
  const { source, id } = fieldsOf(value);
  return isOneOf(changeSources, source) && isCount(id) ? { source, id } : null;
}

const requests: Readonly<Record<string, (given: Fields) => CardRequest | null>> = {
  edit: editOf,
  assign: ({ bot }) => (isOrNull(isCount, bot) ? { kind: "assign", bot } : null),
  move: ({ place, before }) => (isOneOf(places, place) && isOrNull(isCount, before) ? { kind: "move", place, before } : null),
  fix: ({ isFixed }) => (typeof isFixed === "boolean" ? { kind: "fix", isFixed } : null),
  approve: ({ reason }) => (isOptional(isText, reason) ? { kind: "approve", ...(reason !== undefined && { reason }) } : null),
  unapprove: ({ reason }) => (isOptional(isText, reason) ? { kind: "unapprove", ...(reason !== undefined && { reason }) } : null),
  confirmApproval: ({ change }) => (isCount(change) ? { kind: "confirmApproval", change } : null),
  remove: () => ({ kind: "remove" }),
};

function createOnce() {
  const answers = new Map<string, { readonly content: string; readonly answer: Answer }>();
  return (id: unknown, content: unknown, run: () => Answer): Answer => {
    if (!isText(id) || !id || id.length > longestIdentifier) return failures.invalidBody;
    const given = JSON.stringify(content);
    const earlier = answers.get(id);
    if (earlier) return earlier.content === given ? earlier.answer : requestReused;
    const answer = run();
    if (answer.status >= 300) return answer;
    answers.set(id, { content: given, answer });
    if (answers.size > rememberedRequests) answers.delete(answers.keys().next().value ?? "");
    return answer;
  };
}

function changed(result: ReturnType<BoardPage["start"]> | ReturnType<BoardPage["cancel"]> | ReturnType<BoardPage["answer"]>): Answer {
  return result.kind === "started" || result.kind === "cancelled" || result.kind === "answered" ? { status: 200, body: { card: result.card } satisfies ChangedCardAnswer } : refusalOf(result);
}

function cardRoute(method: Route["method"], end: string, answer: (key: CardKey, body: unknown, parameters: Readonly<Record<string, string>>) => Answer): Route {
  return {
    method,
    pattern: `/api/board/:project/cards/:number${end}`,
    answer: ({ parameters, body }) => {
      const [project, number] = [numberIn(parameters["project"] ?? ""), numberIn(parameters["number"] ?? "")];
      return project && number ? answer({ project, number }, body, parameters) : cardNotFound;
    },
  };
}

export function boardRoutes(page: BoardPage): readonly Route[] {
  const once = createOnce();

  function create(project: number, body: unknown): Answer {
    const { id, title, details, doneWhen, priority, cardKind, bot, epic = null } = fieldsOf(body);
    if (!isText(title) || !isText(details) || !isText(doneWhen) || !isOrNull(isPriority, priority) || !isOrNull(isCardKind, cardKind) || !isOrNull(isCount, bot) || !isOrNull(isCount, epic)) return failures.invalidBody;
    const proposal = { project, title, details, doneWhen, priority, cardKind, bot, ideaOf: null, epic };
    return once(id, proposal, () => {
      const result = page.create(proposal);
      return result.kind === "created" ? { status: 201, body: { card: result.card } satisfies ChangedCardAnswer } : refusalOf(result);
    });
  }

  function comment(key: CardKey, body: unknown): Answer {
    const { id, text } = fieldsOf(body);
    if (!isText(text)) return failures.invalidBody;
    return once(id, [key, text], () => {
      const result = page.comment(key, text);
      return result.kind === "commented" ? done : refusalOf(result);
    });
  }

  function changeEpic(project: number, request: EpicRequest): Answer {
    const result = page.changeEpic(project, request);
    if (result.kind !== "epicChanged" && result.kind !== "epicUnchanged") return refusalOf(result);
    if (request.kind === "remove") return done;
    return result.epic ? { status: request.kind === "create" ? 201 : 200, body: { epic: result.epic } satisfies EpicAnswer } : epicNotFound;
  }

  const epicRoute = (end: string, requestOf: (epic: number, given: Fields) => EpicRequest | null): Route => ({
    method: "POST",
    pattern: `/api/board/:project/epics/:epic/${end}`,
    answer: ({ parameters, body }) => {
      const [project, epic] = [numberIn(parameters["project"] ?? ""), numberIn(parameters["epic"] ?? "")];
      if (!project || !epic) return epicNotFound;
      const request = requestOf(epic, fieldsOf(body));
      return request ? changeEpic(project, request) : failures.invalidBody;
    },
  });

  return [
    {
      method: "GET",
      pattern: "/api/board/labels",
      answer: ({ query }) => ({ status: 200, body: { labels: page.labels(query.getAll("key").slice(0, mostLabels)) } satisfies CardLabelsAnswer }),
    },
    {
      method: "GET",
      pattern: "/api/board/:project",
      answer: ({ parameters: { project = "" }, query }) => {
        const id = numberIn(project);
        const list = id && page.list(id, numberIn(query.get("done") ?? "") ?? doneShownFirst);
        return list ? { status: 200, body: list satisfies BoardListAnswer } : projectNotFound;
      },
    },
    {
      method: "GET",
      pattern: "/api/board/:project/done",
      answer: ({ parameters: { project = "" }, query }) => {
        const [id, filter] = [numberIn(project), filterIn(query)];
        if (!filter) return filterRefused;
        const found = id && page.filterDone(id, numberIn(query.get("shown") ?? "") ?? doneShownFirst, (prefix) => cardFilter(filter, prefix));
        return found ? { status: 200, body: found satisfies FilteredDoneAnswer } : projectNotFound;
      },
    },
    {
      method: "POST",
      pattern: "/api/board/:project/cards",
      answer: ({ parameters: { project = "" }, body }) => {
        const id = numberIn(project);
        return id ? create(id, body) : projectNotFound;
      },
    },
    cardRoute("GET", "", (key) => {
      const open = page.open(key);
      return open ? { status: 200, body: open satisfies CardAnswer } : cardNotFound;
    }),
    cardRoute("POST", "/start", (key, body) => {
      const { request, version, lastLine: given, check, missing } = fieldsOf(body);
      const lastLine = lastLineOf(given);
      if (!isIdentifier(request) || !isCount(version) || !lastLine || !isOrNull(isCount, check) || !isOrNull(isText, missing)) return failures.invalidBody;
      return changed(page.start(key, { request, version, lastLine, check, missing }));
    }),
    cardRoute("POST", "/cancel", (key, body) => {
      const { run } = fieldsOf(body);
      return isCount(run) ? changed(page.cancel(key, run)) : failures.invalidBody;
    }),
    cardRoute("POST", "/answer", (key, body) => {
      const { request, run, question, text } = fieldsOf(body);
      return isIdentifier(request) && isCount(run) && isCount(question) && isText(text) ? changed(page.answer(key, run, { request, question, text })) : failures.invalidBody;
    }),
    cardRoute("POST", "/comment", comment),
    cardRoute("POST", "/epic", (key, body) => {
      const { epic } = fieldsOf(body);
      if (!isOrNull(isCount, epic)) return failures.invalidBody;
      const result = page.putInEpic(key, epic);
      return result.kind === "changed" ? { status: 200, body: { card: result.card } satisfies ChangedCardAnswer } : refusalOf(result);
    }),
    {
      method: "POST",
      pattern: "/api/board/:project/epics",
      answer: ({ parameters: { project = "" }, body }) => {
        const to = numberIn(project);
        const { id, name } = fieldsOf(body);
        if (!to) return projectNotFound;
        return isText(name) ? once(id, ["epic", to, name], () => changeEpic(to, { kind: "create", name })) : failures.invalidBody;
      },
    },
    epicRoute("rename", (epic, { name }) => (isText(name) ? { kind: "rename", epic, name } : null)),
    epicRoute("remove", (epic) => ({ kind: "remove", epic })),
    cardRoute("POST", "/:action", (key, body, { action = "" }) => {
      const given = fieldsOf(body);
      const parse = Object.hasOwn(requests, action) ? requests[action] : undefined;
      if (!parse) return failures.notFound;
      const request = parse(given);
      if (!request || !isCount(given["version"])) return failures.invalidBody;
      const result = page.change(key, given["version"], request);
      return result.kind === "changed" ? { status: 200, body: { card: result.card } satisfies ChangedCardAnswer } : refusalOf(result);
    }),
    {
      method: "POST",
      pattern: "/api/board/bots/:id/manager",
      answer: ({ parameters: { id = "" }, body }) => {
        const bot = numberIn(id);
        const { project, isManager } = fieldsOf(body);
        if (!isCount(project) || typeof isManager !== "boolean") return failures.invalidBody;
        return bot && page.setManager(project, bot, isManager) === "changed" ? done : botNotFound;
      },
    },
  ];
}
