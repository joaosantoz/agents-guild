import type { ChangedCardAnswer, StaleCardAnswer } from "../../contract/board.ts";
import type { CardWaits, WaitResult } from "../core/team/card-waits.ts";
import { failure, failures } from "./answers.ts";
import type { Answer, Route } from "./routes.ts";

const cardNotFound = failure(404, "card_not_found", "This card isn't on the board anymore.");

const refusals: Readonly<Record<Exclude<WaitResult["kind"], "changed" | "stale">, Answer>> = {
  cardNotFound,
  itself: failure(409, "wait_itself", "A card can't wait for itself."),
  waitedNotFound: failure(404, "wait_card_not_found", "The card to wait for isn't there anymore."),
  alreadyThere: failure(409, "wait_already_there", "This card already waits for that one."),
  tooMany: failure(409, "wait_too_many", "This card already waits for the most cards that it can."),
  circle: failure(409, "wait_circle", "That card already waits for this one, by itself or through others, so none of them would start."),
  notDone: failure(409, "card_not_done", "This card isn't in Done anymore."),
};

function answerOf(result: WaitResult): Answer {
  if (result.kind === "changed") return { status: 200, body: { card: result.card } satisfies ChangedCardAnswer };
  if (result.kind === "stale") return { status: 409, body: { error: { code: "stale", message: "This card changed since you read it." }, card: result.card } satisfies StaleCardAnswer };
  return refusals[result.kind];
}

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const numberIn = (text: string): number | null => (/^[1-9]\d{0,14}$/.test(text) ? Number(text) : null);
const fieldsOf = (body: unknown): Readonly<Record<string, unknown>> => (typeof body === "object" && body !== null ? { ...body } : {});

type Key = Parameters<CardWaits["waitsFor"]>[0];

const route = (end: string, answer: (key: Key, fields: Readonly<Record<string, unknown>>) => Answer): Route => ({
  method: "POST",
  pattern: `/api/board/:project/cards/:number/${end}`,
  answer: ({ parameters, body }) => {
    const [project, number] = [numberIn(parameters["project"] ?? ""), numberIn(parameters["number"] ?? "")];
    return project && number ? answer({ project, number }, fieldsOf(body)) : cardNotFound;
  },
});

export function waitRoutes(waits: Pick<CardWaits, "add" | "remove" | "confirmDone">): readonly Route[] {
  return [
    route("waits/add", (key, { version, card }) => (isCount(version) && isCount(card) ? answerOf(waits.add(key, { version, card })) : failures.invalidBody)),
    route("waits/remove", (key, { version, card }) => (isCount(version) && isCount(card) ? answerOf(waits.remove(key, { version, card })) : failures.invalidBody)),
    route("confirm-done", (key, { version }) => (isCount(version) ? answerOf(waits.confirmDone(key, version)) : failures.invalidBody)),
  ];
}
