import type { EmptyBoxRequest, ReleasePairRequest, SendAgainRequest } from "../../contract/queue.ts";
import type { CancelReminderAnswer } from "../../contract/reminders.ts";
import type { ErrorAnswer } from "../../contract/requests.ts";
import type { BotLeadAnswer, BotLeadRequest, BotLookAnswer, BotLookRequest, BotOrdersAnswer, CreatedAnswer, DescribeBotRequest, KeepOffRequest, LeftOverTerminal, NewBotAnswer, NewBotRequest, NewProjectRequest, SendsDuringWorkRequest, StopTurnAnswer, StopTurnRequest, UndoChangeRequest } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { lostText } from "../saving.ts";

export type Refusal = { readonly code: string; readonly message: string; readonly address: string | null; readonly order?: number; readonly isOfKeepOff?: true };

export type Sent<Answer> = { readonly kind: "done"; readonly answer: Answer } | { readonly kind: "refused"; readonly refusal: Refusal };

export async function postTo<Answer>(ask: Ask, path: string, body: object, read: (response: Response) => Promise<Answer>): Promise<Sent<Answer>> {
  try {
    const response = await ask(path, body);
    if (response.ok) return { kind: "done", answer: await read(response) };
    const { error } = (await response.json()) as ErrorAnswer;
    return { kind: "refused", refusal: { code: error.code, message: error.message, address: error.address ?? null } };
  } catch {
    return { kind: "refused", refusal: { code: "no_answer", message: "The server didn't answer. Look at the team before you try again.", address: null } };
  }
}

const post = <Answer>(ask: Ask, path: string, body: object, read: (response: Response) => Promise<Answer>): Promise<Sent<Answer>> => postTo(ask, `/api/team/${path}`, body, read);

const nothing = async (): Promise<null> => null;

export const createProject = (ask: Ask, project: NewProjectRequest): Promise<Sent<CreatedAnswer>> => post(ask, "projects", project, (response) => response.json() as Promise<CreatedAnswer>);

export const setSendsDuringWork = (ask: Ask, project: number, isOn: boolean): Promise<Sent<null>> => post(ask, `projects/${project}/sends-during-work`, { isOn } satisfies SendsDuringWorkRequest, nothing);

export const createBot = (ask: Ask, bot: NewBotRequest): Promise<Sent<NewBotAnswer>> => post(ask, "bots", bot, (response) => response.json() as Promise<NewBotAnswer>);

export const changeBot = (ask: Ask, id: number, action: "start" | "stop" | "remove"): Promise<Sent<null>> => post(ask, `bots/${id}/${action}`, {}, nothing);

export const pinBot = (ask: Ask, id: number, action: "pin" | "unpin"): Promise<Sent<null>> => post(ask, `bots/${id}/${action}`, {}, nothing);

export const stopTurn = (ask: Ask, id: number, turn: string): Promise<Sent<StopTurnAnswer>> => post(ask, `bots/${id}/stop-turn`, { turn } satisfies StopTurnRequest, (response) => response.json() as Promise<StopTurnAnswer>);

export const cancelReminder = (ask: Ask, bot: number, reminder: number): Promise<Sent<CancelReminderAnswer>> => post(ask, `bots/${bot}/reminders/${reminder}/cancel`, {}, (response) => response.json() as Promise<CancelReminderAnswer>);

const lostKeepText = "The server didn't answer. It is safe to try again.";

// "order" is the one that the page showed, so a bot that was turned on meanwhile stays on. The server can have done it even when its answer was lost.
export async function keepOff(ask: Ask, id: number, order: number): Promise<Sent<null>> {
  const sent = await post(ask, `bots/${id}/keep-off`, { order } satisfies KeepOffRequest, nothing);
  if (sent.kind === "done") return sent;
  const lost = sent.refusal.code === "no_answer" ? { message: lostKeepText, order } : {};
  return { kind: "refused", refusal: { ...sent.refusal, ...lost, isOfKeepOff: true } };
}

export async function ordersOf(ask: Ask, bot: number): Promise<BotOrdersAnswer | null> {
  try {
    const response = await ask(`/api/team/bots/${bot}/orders`);
    return response.ok ? ((await response.json()) as BotOrdersAnswer) : null;
  } catch {
    return null;
  }
}

export const changeLook = (ask: Ask, id: number, look: BotLookRequest): Promise<Sent<BotLookAnswer>> => post(ask, `bots/${id}/look`, look, (response) => response.json() as Promise<BotLookAnswer>);

export const chooseLead = (ask: Ask, id: number, lead: BotLeadRequest): Promise<Sent<BotLeadAnswer>> => post(ask, `bots/${id}/lead`, lead, (response) => response.json() as Promise<BotLeadAnswer>);

export const closeLeftOver = (ask: Ask, { address, createdAtMilliseconds }: LeftOverTerminal): Promise<Sent<null>> => post(ask, "left-over/close", { address, createdAtMilliseconds }, nothing);

export const closeOldTerminal = (ask: Ask, bot: number, { address, createdAtMilliseconds }: LeftOverTerminal): Promise<Sent<null>> => post(ask, `bots/${bot}/close-old-terminal`, { address, createdAtMilliseconds }, nothing);

export const cancelDelivery = (ask: Ask, delivery: number): Promise<Sent<null>> => post(ask, `deliveries/${delivery}/cancel`, {}, nothing);

export const changeTry = (ask: Ask, delivery: number, action: "try-now" | "give-up"): Promise<Sent<null>> => post(ask, `deliveries/${delivery}/${action}`, {}, nothing);

export const sendAgainAfterWarning = (ask: Ask, delivery: number): Promise<Sent<null>> => post(ask, `deliveries/${delivery}/send-again`, { mayArriveTwice: true } satisfies SendAgainRequest, nothing);

export const goOnAfterFailures = (ask: Ask, bot: number, lastFailureAtMilliseconds: number): Promise<Sent<null>> => post(ask, `bots/${bot}/go-on`, { lastFailureAtMilliseconds }, nothing);

export const releasePair = (ask: Ask, bot: number, pair: ReleasePairRequest): Promise<Sent<null>> => post(ask, `bots/${bot}/release-pair`, pair, nothing);

export const sendRestored = (ask: Ask, delivery: number): Promise<Sent<null>> => post(ask, `restored-messages/${delivery}/send-again`, { mayArriveTwice: true } satisfies SendAgainRequest, nothing);

export const closeRestore = (ask: Ask, restore: number): Promise<Sent<null>> => post(ask, `restores/${restore}/close`, {}, nothing);

export async function changePause(ask: Ask, action: "pause" | "go-on"): Promise<Sent<null>> {
  const sent = await post(ask, action, {}, nothing);
  return sent.kind === "refused" && sent.refusal.code === "no_answer" ? { kind: "refused", refusal: { ...sent.refusal, message: lostText } } : sent;
}

export const sayBoxIsEmpty = (ask: Ask, bot: number, { address, createdAtMilliseconds, seen }: EmptyBoxRequest): Promise<Sent<null>> => post(ask, `bots/${bot}/box-is-empty`, { address, createdAtMilliseconds, seen }, nothing);

export type BotDetails = { readonly name: string; readonly description: string };

export async function saveDetails(ask: Ask, id: number, before: BotDetails, after: BotDetails, version: number): Promise<Sent<null>> {
  const renamed: Sent<null> = after.name === before.name ? { kind: "done", answer: null } : await post(ask, `bots/${id}/rename`, { name: after.name }, nothing);
  if (renamed.kind === "refused" || after.description === before.description) return renamed;
  return post(ask, `bots/${id}/describe`, { description: after.description, version } satisfies DescribeBotRequest, nothing);
}

export const undoChange = (ask: Ask, change: number, version: number): Promise<Sent<null>> => post(ask, `changes/${change}/undo`, { version } satisfies UndoChangeRequest, nothing);
