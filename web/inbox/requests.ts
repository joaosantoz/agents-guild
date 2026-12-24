import type { RepeatMessageRequest } from "../../contract/inbox.ts";
import type { Ask } from "../connection.ts";
import { postTo, type Sent } from "../team/requests.ts";

const nothing = async (): Promise<null> => null;
const post = (ask: Ask, path: string, body: object = {}): Promise<Sent<null>> => postTo(ask, path, body, nothing);

export const closeCall = (ask: Ask, call: number): Promise<Sent<null>> => post(ask, `/api/team/inbox/calls/${call}/done`);

export const closeMessage = (ask: Ask, delivery: number): Promise<Sent<null>> => post(ask, `/api/team/inbox/deliveries/${delivery}/done`);

export const repeatAfterWarning = (ask: Ask, delivery: number): Promise<Sent<null>> => post(ask, `/api/team/inbox/deliveries/${delivery}/send-again`, { mayRepeatWork: true } satisfies RepeatMessageRequest);

export const callAgainAfterWarning = (ask: Ask, delivery: number): Promise<Sent<null>> => post(ask, `/api/rooms/deliveries/${delivery}/call-again`);

export async function closeMessages(ask: Ask, deliveries: readonly number[]): Promise<Sent<null>> {
  const [first, ...others] = deliveries;
  if (first === undefined) return { kind: "done", answer: null };
  const sent = await closeMessage(ask, first);
  return sent.kind === "refused" ? sent : closeMessages(ask, others);
}
