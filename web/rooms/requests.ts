import type { ErrorAnswer } from "../../contract/requests.ts";
import type { CallsChangedAnswer, NewRoomAnswer, NewRoomRequest, RoomCallAnswer, RoomCallsAnswer, RoomMessageAnswer, RoomMessageRequest, RoomMessagesAnswer, ThreadMessagesAnswer } from "../../contract/rooms.ts";
import type { Ask } from "../connection.ts";

export type Sent<Answer> =
  | { readonly kind: "done"; readonly answer: Answer }
  | { readonly kind: "refused"; readonly message: string; readonly calls: RoomCallsAnswer | null; readonly code?: string };

const noAnswer = "The server didn't answer. It is safe to try again.";

function queryOf(place: { readonly before: number } | { readonly after: number } | null): string {
  if (place === null) return "";
  return "before" in place ? `?before=${place.before}` : `?after=${place.after}`;
}

export function roomRequests(ask: Ask) {
  async function request<Answer>(path: string, body?: object): Promise<Sent<Answer>> {
    try {
      const response = await ask(`/api/rooms${path}`, body);
      const text = await response.text();
      const answer: unknown = text ? JSON.parse(text) : null;
      if (response.ok) return { kind: "done", answer: answer as Answer };
      const { error, calls } = answer as ErrorAnswer & Partial<CallsChangedAnswer>;
      return { kind: "refused", message: error.message, calls: calls ?? null, code: error.code };
    } catch {
      return { kind: "refused", message: noAnswer, calls: null };
    }
  }

  return {
    messages: (room: number, place: { readonly before: number } | { readonly after: number } | null) => {
      return request<RoomMessagesAnswer>(`/${room}/messages${queryOf(place)}`);
    },
    calls: (room: number, text: string) => request<RoomCallsAnswer>(`/${room}/calls`, { text }),
    send: (room: number, message: RoomMessageRequest) => request<RoomMessageAnswer>(`/${room}/messages`, message),
    threadMessages: (first: number, place: { readonly before: number } | { readonly after: number } | null) => request<ThreadMessagesAnswer>(`/messages/${first}/thread/messages${queryOf(place)}`),
    threadCalls: (first: number, text: string) => request<RoomCallsAnswer>(`/messages/${first}/thread/calls`, { text }),
    sendInThread: (first: number, message: RoomMessageRequest) => request<RoomMessageAnswer>(`/messages/${first}/thread/messages`, message),
    create: (room: NewRoomRequest) => request<NewRoomAnswer>("", room),
    rename: (room: number, name: string) => request<null>(`/${room}/rename`, { name }),
    remove: (room: number) => request<null>(`/${room}/remove`, {}),
    addMember: (room: number, bot: number) => request<null>(`/${room}/members`, { bot }),
    removeMember: (room: number, bot: number) => request<null>(`/${room}/members/${bot}/remove`, {}),
    callAgain: (delivery: number) => request<RoomCallAnswer>(`/deliveries/${delivery}/call-again`, {}),
    callOverLimit: (message: number, bot: number) => request<RoomCallAnswer>(`/messages/${message}/call-over-limit`, { bot }),
  };
}

export type RoomRequests = ReturnType<typeof roomRequests>;
