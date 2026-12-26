import { botArchived } from "./team.ts";
import type { RestoredMessagesAnswer } from "../../contract/restores.ts";
import type { TeamRestores } from "../core/team/restores.ts";
import { failure } from "./answers.ts";
import type { Answer, Route } from "./routes.ts";

const restoreNotFound = failure(404, "restore_not_found", "This restored copy doesn't exist.");
const warningNotShown = failure(400, "warning_not_shown", "The message may have gone out already. The page must warn the user before it sends the message again.");

const sendAnswers: Readonly<Record<ReturnType<TeamRestores["send"]>, Answer>> = {
  sent: { status: 204 },
  notFound: failure(404, "message_not_found", "This message wasn't cancelled by a restored copy."),
  botArchived,
  botRemoved: failure(409, "bot_removed", "This bot was removed, so the message can't be sent again."),
  notInRoom: failure(409, "not_in_room", "The bot isn't in this room anymore, or the room was removed."),
  anotherCallOpen: failure(409, "another_call_open", "Another call to this bot is open in the room. Try again when it ends."),
  calledAgain: failure(409, "called_again", "This call was already made again in the room."),
};

const idIn = (text: string | null | undefined): number | null => (/^[1-9]\d{0,14}$/.test(text ?? "") ? Number(text) : null);
const isWarned = (body: unknown): boolean => typeof body === "object" && body !== null && "mayArriveTwice" in body && body.mayArriveTwice === true;

export function restoreRoutes(restores: TeamRestores): readonly Route[] {
  return [
    {
      method: "GET",
      pattern: "/api/team/restores/:id/messages",
      answer: ({ parameters, query }) => {
        const [id, given] = [idIn(parameters["id"]), query.get("before")];
        const before = idIn(given);
        if (given !== null && before === null) return failure(400, "invalid_place", "This isn't the number of a message.");
        const part = id && restores.part(id, before);
        return part ? { status: 200, body: part satisfies RestoredMessagesAnswer } : restoreNotFound;
      },
    },
    {
      method: "POST",
      pattern: "/api/team/restores/:id/close",
      answer: ({ parameters }) => (restores.close(idIn(parameters["id"]) ?? 0) ? { status: 204 } : restoreNotFound),
    },
    {
      method: "POST",
      pattern: "/api/team/restored-messages/:id/send-again",
      answer: ({ parameters, body }) => (isWarned(body) ? sendAnswers[restores.send(idIn(parameters["id"]) ?? 0)] : warningNotShown),
    },
  ];
}
