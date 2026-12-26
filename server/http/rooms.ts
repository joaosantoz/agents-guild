import { botArchived } from "./team.ts";
import type { CallsChangedAnswer, NewRoomAnswer, RoomCallAnswer, RoomCallsAnswer, RoomMessageAnswer, RoomMessagesAnswer, ThreadMessagesAnswer } from "../../contract/rooms.ts";
import type { RoomMessages } from "../core/team/room-messages.ts";
import type { RoomsPage } from "../core/team/rooms-page.ts";
import { failure, failures } from "./answers.ts";
import { attachedIn, imagesRefused } from "./images.ts";
import type { Answer, Route } from "./routes.ts";

type Fields = Readonly<Record<string, unknown>>;
type CallResult = ReturnType<RoomMessages["callAgain"]> | ReturnType<RoomMessages["callOverLimit"]>;

const roomNotFound = failure(404, "room_not_found", "This room doesn't exist anymore.");
const callNotFound = failure(404, "call_not_found", "This call doesn't exist.");
const requestReused = failure(409, "request_reused", "This identifier was already used for another message.");
const quoteNotFound = failure(404, "quote_not_found", "The quoted message isn't in this room. Nothing was saved.");
const messageNotFound = failure(404, "message_not_found", "This message isn't in a room anymore, or is in a thread, where no other thread can begin.");
const done: Answer = { status: 204 };
const botNotFound = failure(404, "bot_not_found", "This bot isn't in the project.");
const nameTaken = failure(409, "name_taken", "Another room of this project has this name.");
const invalidName = failure(400, "invalid_name", "This name can't be used. It can have up to 50 characters, without spaces at the ends or characters that don't show.");
const twoPlaces = failure(400, "two_places", "Ask for what comes before a message or after one, not both.");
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
  botArchived,
};

const fieldsOf = (body: unknown): Fields => (typeof body === "object" && body !== null ? { ...body } : {});
const numberIn = (text = ""): number | null => (/^[1-9]\d{0,14}$/.test(text) ? Number(text) : null);
const isId = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const isRequest = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
const areBots = (value: unknown): value is readonly number[] => Array.isArray(value) && value.every(isId);

type Writing = Omit<Parameters<RoomMessages["save"]>[0], "room">;

function save(body: unknown, write: (message: Writing) => ReturnType<RoomMessages["save"]> | ReturnType<RoomMessages["saveInThread"]>): Answer {
  const { id, text, bots, quoted = null, images: givenImages, files: givenFiles } = fieldsOf(body);
  const attached = attachedIn(givenImages, givenFiles);
  if (!isRequest(id) || typeof text !== "string" || !areBots(bots) || !attached || (quoted !== null && !isId(quoted))) return failures.invalidBody;
  const result = write({ text, request: id, expected: bots, quoted, ...attached });
  if (result.kind === "textRefused") return failure(400, "text_refused", result.problem);
  if (result.kind === "roomNotFound") return roomNotFound;
  if (result.kind === "messageNotFound") return messageNotFound;
  if (result.kind === "requestReused") return requestReused;
  if (result.kind === "quoteNotFound") return quoteNotFound;
  if (result.kind === "imageRefused" || result.kind === "imagesNotSeen") return imagesRefused(result);
  if (result.kind === "saved") return { status: 200, body: { message: result.message, bots: result.bots } satisfies RoomMessageAnswer };
  const error = { code: "calls_changed", message: "The bots that this message calls changed. Look at them and send it again." } as const;
  return { status: 409, body: { error, calls: result.calls } satisfies CallsChangedAnswer };
}

function roomRoute(method: Route["method"], end: string, answer: (room: number, asked: { readonly fields: Fields; readonly query: URLSearchParams; readonly bot: number | null }) => Answer): Route {
  return {
    method,
    pattern: `/api/rooms/:room${end}`,
    answer: ({ parameters, query, body }) => {
      const room = numberIn(parameters["room"]);
      return room ? answer(room, { fields: fieldsOf(body), query, bot: numberIn(parameters["bot"]) }) : roomNotFound;
    },
  };
}

function read(query: URLSearchParams, partAt: (place: Parameters<RoomsPage["part"]>[1]) => RoomMessagesAnswer | ThreadMessagesAnswer | null, notFound: Answer): Answer {
  const [before, after] = [query.get("before"), query.get("after")];
  if (before !== null && after !== null) return twoPlaces;
  const given = before ?? after;
  const message = given === "0" ? 0 : numberIn(given ?? "");
  if (given !== null && message === null) return failure(400, "invalid_place", "This isn't the number of a message.");
  const kind = before === null ? "after" : "before";
  const part = partAt(message === null ? { kind: "newest" } : { kind, message });
  return part ? { status: 200, body: part } : notFound;
}

function threadRoute(method: Route["method"], end: string, answer: (first: number, asked: { readonly body: unknown; readonly query: URLSearchParams }) => Answer): Route {
  return {
    method,
    pattern: `/api/rooms/messages/:message/thread/${end}`,
    answer: ({ parameters, body, query }) => {
      const first = numberIn(parameters["message"]);
      return first ? answer(first, { body, query }) : messageNotFound;
    },
  };
}

function threadRoutes(rooms: RoomMessages, page: RoomsPage): readonly Route[] {
  return [
    threadRoute("GET", "messages", (first, { query }) => read(query, (place) => page.threadPart(first, place), messageNotFound)),
    threadRoute("POST", "messages", (first, { body }) => save(body, (message) => rooms.saveInThread({ first, ...message }))),
    threadRoute("POST", "calls", (first, { body }) => {
      const { text } = fieldsOf(body);
      if (typeof text !== "string") return failures.invalidBody;
      const calls = rooms.callsInThread(first, text);
      return calls ? { status: 200, body: calls satisfies RoomCallsAnswer } : messageNotFound;
    }),
  ];
}

function create(page: RoomsPage, { project, name, members }: Fields): Answer {
  if (!isId(project) || typeof name !== "string" || !areBots(members)) return failures.invalidBody;
  const result = page.create({ project, name, members });
  if (result.kind === "created") return { status: 201, body: { id: result.id } satisfies NewRoomAnswer };
  return { projectNotFound: failure(404, "project_not_found", "This project doesn't exist."), invalidName, nameTaken, botNotFound, botArchived }[result.kind];
}

function roomPageRoutes(page: RoomsPage): readonly Route[] {
  return [
    { method: "POST", pattern: "/api/rooms", answer: ({ body }) => create(page, fieldsOf(body)) },
    roomRoute("GET", "/messages", (room, { query }) => read(query, (place) => page.part(room, place), roomNotFound)),
    roomRoute("POST", "/rename", (room, { fields: { name } }) => (typeof name === "string" ? { renamed: done, invalidName, nameTaken, notFound: roomNotFound }[page.rename(room, name)] : failures.invalidBody)),
    roomRoute("POST", "/remove", (room) => ({ removed: done, notFound: roomNotFound })[page.remove(room)]),
    roomRoute("POST", "/members", (room, { fields: { bot } }) => (isId(bot) ? { added: done, alreadyMember: done, roomNotFound, botNotFound, botArchived }[page.addMember(room, bot)] : failures.invalidBody)),
    roomRoute("POST", "/members/:bot/remove", (room, { bot }) => (bot ? { removed: done, notFound: callAnswers.notMember }[page.removeMember(room, bot)] : callAnswers.notMember)),
  ];
}

export function roomRoutes(rooms: RoomMessages, page: RoomsPage): readonly Route[] {
  return [
    ...roomPageRoutes(page),
    ...threadRoutes(rooms, page),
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
        return room ? save(body, (message) => rooms.save({ room, ...message })) : roomNotFound;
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
