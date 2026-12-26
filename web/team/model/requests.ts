import type { ChangeModelAnswer, ChangeModelRequest, ModelOptionsAnswer, UndoModelRequest } from "../../../contract/model.ts";
import type { ErrorAnswer } from "../../../contract/requests.ts";
import type { Ask } from "../../connection.ts";
import { postTo, type Sent } from "../requests.ts";

const texts: Readonly<Record<string, string>> = {
  no_answer: "The server didn't answer, so the app doesn't know if the change was saved. Look at the bot before you try again.",
  works_changed: "The work in the background changed. Look at it again.",
};

async function post<Answer>(ask: Ask, path: string, body: object, read: (response: Response) => Promise<Answer>): Promise<Sent<Answer>> {
  const sent = await postTo(ask, `/api/team/${path}`, body, read);
  return sent.kind === "done" ? sent : { ...sent, refusal: { ...sent.refusal, message: texts[sent.refusal.code] ?? sent.refusal.message } };
}

export const worksChanged = "works_changed";
export const worksChangedText = texts[worksChanged] ?? "";

const nothing = async (): Promise<null> => null;
const answered = (response: Response) => response.json() as Promise<ChangeModelAnswer>;

export type OptionsNotRead = { readonly reason: string | null };

export async function readModels(ask: Ask, bot: number): Promise<ModelOptionsAnswer | OptionsNotRead> {
  try {
    const response = await ask(`/api/team/bots/${bot}/models`);
    if (response.ok) return (await response.json()) as ModelOptionsAnswer;
    const { error } = (await response.json()) as ErrorAnswer;
    return { reason: error.code === "models_not_read" ? error.message : null };
  } catch {
    return { reason: null };
  }
}

export type ModelRequests = {
  readonly change: (bot: number, content: Omit<ChangeModelRequest, "request">) => Promise<Sent<ChangeModelAnswer>>;
  readonly undo: (change: number) => Promise<Sent<ChangeModelAnswer>>;
  readonly cancel: (change: number) => Promise<Sent<null>>;
  readonly close: (change: number) => Promise<Sent<null>>;
};

export function modelRequests(ask: Ask, newIdentifier: () => string): ModelRequests {
  let inDoubt: { readonly key: string; readonly request: string } | null = null;

  // The same request sent again after no answer keeps its identifier, so it makes one change.
  async function identified(path: string, content: object): Promise<Sent<ChangeModelAnswer>> {
    const key = JSON.stringify([path, content]);
    const request = inDoubt?.key === key ? inDoubt.request : newIdentifier();
    const sent = await post(ask, path, { ...content, request } satisfies UndoModelRequest, answered);
    inDoubt = sent.kind === "refused" && sent.refusal.code === "no_answer" ? { key, request } : null;
    return sent;
  }

  return {
    change: (bot, content) => identified(`bots/${bot}/model`, content),
    undo: (change) => identified(`model-changes/${change}/undo`, {}),
    cancel: (change) => post(ask, `model-changes/${change}/cancel`, {}, nothing),
    close: (change) => post(ask, `model-changes/${change}/close`, {}, nothing),
  };
}
