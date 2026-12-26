import type { AcceptedBackground, ChangeModelAnswer, ChangeModelRequest, ModelOptionsAnswer } from "../../contract/model.ts";
import type { Asked, ModelChanges } from "../core/team/model-changes.ts";
import { failure, failures } from "./answers.ts";
import type { Answer, Route } from "./routes.ts";
import { botNotFound, modelChanging, uuid, wholeNumber } from "./team.ts";

const longestName = 200;
const mostWorks = 1000;
const done: Answer = { status: 204 };
const changeNotFound = failure(404, "change_not_found", "This change of model doesn't exist.");
const cantChange = failure(409, "bot_cant_change", "The model of this bot can't change now.");
const replaced = failure(409, "change_replaced", "This change isn't the last one anymore. Look at the bot again.");

const refusals: Readonly<Record<Exclude<Asked["kind"], "saved">, Answer>> = {
  botNotFound,
  changeNotFound,
  modelChanging,
  botCantChange: cantChange,
  changeReplaced: replaced,
  worksChanged: failure(409, "works_changed", "The work in the background changed. Look at it again."),
  optionNotFound: failure(400, "option_not_found", "The agent of this bot doesn't offer this model with this effort."),
  alreadyUses: failure(409, "already_uses", "This bot already uses this model and this effort."),
  requestReused: failure(409, "request_reused", "This request was already used for another change."),
  wouldStopWork: failure(409, "would_stop_work", "The change would stop a work in the background, or the app doesn't know if there is one."),
};

const fieldsOf = (body: unknown): Readonly<Record<string, unknown>> => (typeof body === "object" && body !== null ? { ...body } : {});
const isName = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= longestName;
const requestIn = (body: unknown): string | null => {
  const { request } = fieldsOf(body);
  return typeof request === "string" && uuid.test(request) ? request : null;
};

function acceptedIn(value: unknown): AcceptedBackground | null {
  const { kind, keys } = fieldsOf(value);
  if (kind === "wait" || kind === "stopNotKnown") return { kind };
  return kind === "stop" && Array.isArray(keys) && keys.length <= mostWorks && keys.every(isName) ? { kind, keys } : null;
}

function changeIn(body: unknown): ChangeModelRequest | null {
  const { model, effort, background } = fieldsOf(body);
  const [request, accepted] = [requestIn(body), acceptedIn(background)];
  return request && accepted && isName(model) && isName(effort) ? { request, model, effort, background: accepted } : null;
}

const answerTo = (asked: Asked): Answer => (asked.kind === "saved" ? { status: 202, body: { change: asked.change } satisfies ChangeModelAnswer } : refusals[asked.kind]);

function numbered(method: "GET" | "POST", pattern: string, missing: Answer, answer: (id: number, body: unknown) => Answer | Promise<Answer>): Route {
  return { method, pattern, answer: ({ parameters: { id = "" }, body }) => (wholeNumber.test(id) ? answer(Number(id), body) : missing) };
}

async function unlessNotRead(models: ModelChanges, id: number, answer: () => Answer): Promise<Answer> {
  const read = await models.readOptions(id);
  return read.kind === "read" ? answer() : failure(503, "models_not_read", read.words ?? "The agent gave no list and no reason.");
}

export function modelRoutes(models: ModelChanges): readonly Route[] {
  return [
    numbered("GET", "/api/team/bots/:id/models", botNotFound, (id) => unlessNotRead(models, id, () => {
      const answer = models.optionsOf(id);
      if (answer.kind !== "options") return refusals[answer.kind];
      return { status: 200, body: { options: answer.options, present: answer.present } satisfies ModelOptionsAnswer };
    })),
    numbered("POST", "/api/team/bots/:id/model", botNotFound, (id, body) => {
      const asked = changeIn(body);
      return asked ? unlessNotRead(models, id, () => answerTo(models.change(id, { request: asked.request, to: { model: asked.model, effort: asked.effort }, accepts: asked.background }))) : failures.invalidBody;
    }),
    numbered("POST", "/api/team/model-changes/:id/undo", changeNotFound, (id, body) => {
      const request = requestIn(body);
      return request ? answerTo(models.undo(id, request)) : failures.invalidBody;
    }),
    numbered("POST", "/api/team/model-changes/:id/cancel", changeNotFound, (id) => ({ cancelled: done, changing: modelChanging, replaced, notFound: changeNotFound })[models.cancel(id)]),
    numbered("POST", "/api/team/model-changes/:id/close", changeNotFound, (id) => ({ hidden: done, replaced, notFound: changeNotFound })[models.hide(id)]),
  ];
}
