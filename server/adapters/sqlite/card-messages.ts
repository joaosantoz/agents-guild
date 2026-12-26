import type { CardMessage } from "../../core/ports/works.ts";

type Row = Readonly<Record<string, unknown>>;

export const cardMessageColumns = "message.run_part, told_card.project as told_project, told_card.number as told_number, told_card.title as told_title, told_card.removed_ms as told_removed_ms, told_run.id as told_run, told_run.continues as told_continues, told_run.ended_ms as told_ended_ms, starter.id as starter_id, starter.name as starter_name";
export const joinCardMessage = "left join card_run as told_run on told_run.id = message.run left join card as told_card on told_card.id = told_run.card left join bot as starter on starter.id = told_run.started_by";

function starterOf(row: Row): CardMessage["startedBy"] {
  // The app keeps who started the run before, but it was the app that went on.
  if (row["told_continues"] !== null) return { kind: "app" };
  return row["starter_id"] === null ? { kind: "user" } : { kind: "bot", bot: Number(row["starter_id"]), name: String(row["starter_name"]) };
}

export const cardMessageOf = (row: Row): { readonly ofCard?: CardMessage } =>
  row["told_number"] === null || row["run_part"] === "answer" ? {} : { ofCard: { run: Number(row["told_run"]), project: Number(row["told_project"]), number: Number(row["told_number"]), title: String(row["told_title"]), isRemoved: row["told_removed_ms"] !== null, part: row["run_part"] as CardMessage["part"], startedBy: starterOf(row) } };
