import type { CallsChangedAnswer, RoomCallAnswer, RoomCallsAnswer, RoomMessageAnswer } from "../../contract/rooms.ts";
import type { RoomMessages } from "../core/team/room-messages.ts";
import { failure, failures } from "./answers.ts";
import type { Answer, Route } from "./routes.ts";

type Fields = Readonly<Record<string, unknown>>;
type CallResult = ReturnType<RoomMessages["callAgain"]> | ReturnType<RoomMessages["callOverLimit"]>;

const roomNotFound = failure(404, "room_not_found", "This room doesn't exist anymore.");
const callNotFound = failure(404, "call_not_found", "This call doesn't exist.");
const requestReused = failure(409, "request_reused", "This identifier was already used for another message.");
const alreadyCalled: Answer = { status: 200, body: { kind: "alreadyCalled" } satisfies RoomCallAnswer };

const callAnswers: Readonly<Record<CallResult["kind"], Answer>> = {
  called: { status: 200, body: { kind: "called" } satisfies RoomCallAnswer },
  joinedWaitingCall: { status: 200, body: { kind: "joinedWaitingCall" } satisfies RoomCallAnswer },
  alreadyCalled,
  alreadyCalledAgain: alreadyCalled,
  turnNotFailed: failure(409, "turn_not_failed", "This turn didn't fail, so its bot can't be called again."),
  anotherCallOpen: failure(409, "another_call_open", "This bot already has another call in this room. Try again when it ends."),
  notMember: failure(409, "not_member", "This bot isn't in the room anymore."),
  notFound: callNotFound,
};

const fieldsOf = (body: unknown): Fields => (typeof body === "object" && body !== null ? { ...body } : {});
const numberIn = (text = ""): number | null => (/^[1-9]\d{0,14}$/.test(text) ? Number(text) : null);
const isId = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const isRequest = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
const areBots = (value: unknown): value is readonly number[] => Array.isArray(value) && value.every(isId);

function save(rooms: RoomMessages, room: number, body: unknown): Answer {
  const { id, text, bots } = fieldsOf(body);
  if (!isRequest(id) || typeof text !== "string" || !areBots(bots)) return failures.invalidBody;
  const result = rooms.save({ room, text, request: id, expected: bots });
  if (result.kind === "textRefused") return failure(400, "text_refused", result.problem);
  if (result.kind === "roomNotFound") return roomNotFound;
  if (result.kind === "requestReused") return requestReused;
  if (result.kind === "saved") return { status: 200, body: { message: result.message, bots: result.bots } satisfies RoomMessageAnswer };
  const error = { code: "calls_changed", message: "The bots that this message calls changed. Look at them and send it again." } as const;
  return { status: 409, body: { error, calls: result.calls } satisfies CallsChangedAnswer };
}

export function roomRoutes(rooms: RoomMessages): readonly Route[] {
  return [
    {
      method: "POST",
      pattern: "/api/rooms/:room/calls",
      answer: ({ parameters, body }) => {
        const room = numberIn(parameters["room"]);
        const { text } = fieldsOf(body);
        if (typeof text !== "string") return failures.invalidBody;
        const calls = room && rooms.callsIn(room, text);
        return calls ? { status: 200, body: calls satisfies RoomCallsAnswer } : roomNotFound;
      },
    },
    {
      method: "POST",
      pattern: "/api/rooms/:room/messages",
      answer: ({ parameters, body }) => {
        const room = numberIn(parameters["room"]);
        return room ? save(rooms, room, body) : roomNotFound;
      },
    },
    {
      method: "POST",
      pattern: "/api/rooms/deliveries/:delivery/call-again",
      answer: ({ parameters }) => {
        const delivery = numberIn(parameters["delivery"]);
        return delivery ? callAnswers[rooms.callAgain(delivery).kind] : callNotFound;
      },
    },
    {
      method: "POST",
      pattern: "/api/rooms/messages/:message/call-over-limit",
      answer: ({ parameters, body }) => {
        const message = numberIn(parameters["message"]);
        const { bot } = fieldsOf(body);
        if (!isId(bot)) return failures.invalidBody;
        return message ? callAnswers[rooms.callOverLimit(message, bot).kind] : callNotFound;
      },
    },
  ];
}
