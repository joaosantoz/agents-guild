import type { EmptyBoxRequest } from "../../contract/queue.ts";
import type { ErrorAnswer } from "../../contract/requests.ts";
import type { LeftOverTerminal, NewBotAnswer, NewBotRequest, NewProjectRequest } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";

export type Refusal = { readonly code: string; readonly message: string; readonly address: string | null };

export type Sent<Answer> = { readonly kind: "done"; readonly answer: Answer } | { readonly kind: "refused"; readonly refusal: Refusal };

async function post<Answer>(ask: Ask, path: string, body: object, read: (response: Response) => Promise<Answer>): Promise<Sent<Answer>> {
  try {
    const response = await ask(`/api/team/${path}`, body);
    if (response.ok) return { kind: "done", answer: await read(response) };
    const { error } = (await response.json()) as ErrorAnswer;
    return { kind: "refused", refusal: { code: error.code, message: error.message, address: error.address ?? null } };
  } catch {
    return { kind: "refused", refusal: { code: "no_answer", message: "The server didn't answer. Look at the team before you try again.", address: null } };
  }
}

const nothing = async (): Promise<null> => null;

export const createProject = (ask: Ask, project: NewProjectRequest): Promise<Sent<null>> => post(ask, "projects", project, nothing);

export const createBot = (ask: Ask, bot: NewBotRequest): Promise<Sent<NewBotAnswer>> => post(ask, "bots", bot, (response) => response.json() as Promise<NewBotAnswer>);

export const changeBot = (ask: Ask, id: number, action: "start" | "stop" | "remove"): Promise<Sent<null>> => post(ask, `bots/${id}/${action}`, {}, nothing);

export const closeLeftOver = (ask: Ask, { address, createdAtMilliseconds }: LeftOverTerminal): Promise<Sent<null>> => post(ask, "left-over/close", { address, createdAtMilliseconds }, nothing);

export const cancelDelivery = (ask: Ask, delivery: number): Promise<Sent<null>> => post(ask, `deliveries/${delivery}/cancel`, {}, nothing);

export const changePause = (ask: Ask, action: "pause" | "go-on"): Promise<Sent<null>> => post(ask, action, {}, nothing);

export const sayBoxIsEmpty = (ask: Ask, bot: number, { address, createdAtMilliseconds, seen }: EmptyBoxRequest): Promise<Sent<null>> => post(ask, `bots/${bot}/box-is-empty`, { address, createdAtMilliseconds, seen }, nothing);

export type BotDetails = { readonly name: string; readonly description: string };

export async function saveDetails(ask: Ask, id: number, before: BotDetails, after: BotDetails): Promise<Sent<null>> {
  const renamed: Sent<null> = after.name === before.name ? { kind: "done", answer: null } : await post(ask, `bots/${id}/rename`, { name: after.name }, nothing);
  if (renamed.kind === "refused" || after.description === before.description) return renamed;
  return post(ask, `bots/${id}/describe`, { description: after.description }, nothing);
}
