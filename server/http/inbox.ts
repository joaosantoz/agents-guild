import { botArchived } from "./team.ts";
import type { GoOnAfterCrashAnswer, GoOnAfterCrashRequest, InboxView, RepeatMessageAnswer, RepeatMessageRequest } from "../../contract/inbox.ts";
import type { TeamSeen } from "../core/team/inbox-lines.ts";
import type { Crashes } from "../core/team/crashes.ts";
import type { Inbox } from "../core/team/inbox.ts";
import { failure, failures } from "./answers.ts";
import type { Answer, Route } from "./routes.ts";

const done: Answer = { status: 204 };
const callNotFound = failure(404, "call_not_found", "This call doesn't exist.");
const deliveryNotFound = failure(404, "delivery_not_found", "This message doesn't exist.");
const crashNotFound = failure(404, "crash_not_found", "This crash doesn't exist.");
const notEnded = failure(409, "not_ended", "This message didn't fail and wasn't interrupted.");
const warningNotShown = failure(400, "warning_not_shown", "The bot may have done part of the work. The page must warn the user before it sends the message again.");
const repeatRefusals = {
  notFound: deliveryNotFound,
  notEnded,
  inRoom: failure(409, "in_room", "This message is of a room. Call the bot again there."),
  ofRun: failure(409, "of_run", "This message started a card. Start the card again."),
  botArchived,
  botRemoved: failure(409, "bot_removed", "This bot was removed, so the message can't be sent again."),
};

export function createInboxReader(read: (team: TeamSeen) => InboxView, log: (text: string) => void): (team: TeamSeen | null) => InboxView | null {
  let isFailing = false;
  return (team) => {
    try {
      const view = team && read(team);
      isFailing = false;
      return view;
    } catch (error) {
      if (!isFailing) log(`The Inbox can't be read: ${error instanceof Error ? error.message : "unknown error"}`);
      isFailing = true;
      return null;
    }
  };
}

const isWarned = (body: unknown): body is RepeatMessageRequest => typeof body === "object" && body !== null && "mayRepeatWork" in body && body.mayRepeatWork === true;

const mostCuts = 1000;
const hasCuts = (body: unknown): body is GoOnAfterCrashRequest =>
  typeof body === "object" && body !== null && "cuts" in body && Array.isArray(body.cuts) && body.cuts.length <= mostCuts && body.cuts.every((cut) => Number.isSafeInteger(cut) && cut > 0);

function repeat(inbox: Inbox, delivery: number): Answer {
  const result = inbox.repeat(delivery);
  return result.kind === "sent" ? { status: 200, body: { message: result.message } satisfies RepeatMessageAnswer } : repeatRefusals[result.kind];
}

const route = (path: string, notFound: Answer, answer: (id: number, body: unknown) => Answer): Route => ({
  method: "POST",
  pattern: `/api/team/inbox/${path}`,
  answer: ({ parameters: { id = "" }, body }) => (/^[1-9]\d{0,14}$/.test(id) ? answer(Number(id), body) : notFound),
});

export const inboxRoutes = (inbox: Inbox, crashes: Crashes): readonly Route[] => [
  route("crashes/:id/go-on", crashNotFound, (id, body) => (hasCuts(body) ? { status: 200, body: { goesOn: crashes.goOn(id, body.cuts) } satisfies GoOnAfterCrashAnswer } : failures.invalidBody)),
  route("crashes/:id/done", crashNotFound, (id) => ({ closed: done, notFound: crashNotFound })[crashes.close(id)]),
  route("calls/:id/done", callNotFound, (id) => ({ closed: done, notFound: callNotFound })[inbox.closeCall(id)]),
  route("deliveries/:id/done", deliveryNotFound, (id) => ({ closed: done, notFound: deliveryNotFound, notEnded })[inbox.closeDelivery(id)]),
  route("deliveries/:id/send-again", deliveryNotFound, (id, body) => (isWarned(body) ? repeat(inbox, id) : warningNotShown)),
];
