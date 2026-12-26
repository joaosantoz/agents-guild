import { type LetGo, type LetGoView, runReasons } from "../ports/runs.ts";
import { problemToLetGo } from "./bot-starts.ts";
import { valuesOf, written } from "./card-writes.ts";
import { stateOfWaited } from "./card-waits.ts";

export function letGo({ card: { card, column, presenceOf }, bot, goesOn, waitsFor, start }: LetGoView): LetGo {
  if (!waitsFor.every((waited) => stateOfWaited(waited).state === "done")) return { kind: "wait" };
  if (presenceOf(bot) !== "present") return { kind: "end", end: { state: "interrupted", reason: runReasons.botBeingRemoved, by: "app" } };
  const refused = start && problemToLetGo(start);
  if (refused) return { kind: "end", end: { state: "cancelled", reason: `${runReasons.startNotAllowed}: ${refused}`, by: "app" } };
  const isMoving = card.place !== "doing";
  const isFixed = goesOn && card.isFixed;
  const changes = [...(card.isFixed && !isFixed ? [{ field: "fixed", previous: "true", value: "false" } as const] : []), ...(isMoving ? [{ field: "place", previous: card.place, value: "doing" } as const] : [])];
  return { kind: "go", write: written(card, changes, { card: { ...valuesOf(card), place: "doing", isFixed }, order: isMoving ? [...column("doing").map(({ number }) => number), card.number] : null }) };
}
