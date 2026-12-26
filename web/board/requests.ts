import type { BoardListAnswer, BotPermissionsAnswer, CardAnswer, CardDetailsView, CardLabelsAnswer, EpicAnswer, FilteredDoneAnswer, NewEpicRequest, RenameEpicRequest, StarterChangedAnswer } from "../../contract/board.ts";
import type { Filter } from "../../contract/board-filter.ts";
import type { CheckAnswer } from "../../contract/checks.ts";
import type { ErrorAnswer } from "../../contract/requests.ts";
import type { Ask } from "../connection.ts";

export type Sent<Answer> =
  | { readonly kind: "done"; readonly answer: Answer }
  | { readonly kind: "stale"; readonly card: CardDetailsView }
  | { readonly kind: "refused"; readonly code: string; readonly message: string }
  | { readonly kind: "noAnswer" };

async function request<Answer>(ask: Ask, path: string, body?: object): Promise<Sent<Answer>> {
  try {
    const response = await ask(`/api/board/${path}`, body);
    const text = await response.text();
    const answer: unknown = text ? JSON.parse(text) : null;
    if (response.ok) return { kind: "done", answer: answer as Answer };
    const { error, card } = answer as ErrorAnswer & { readonly card?: CardDetailsView };
    return error.code === "stale" && card ? { kind: "stale", card } : { kind: "refused", code: error.code, message: error.message };
  } catch {
    return { kind: "noAnswer" };
  }
}

export type BoardRequests = ReturnType<typeof boardRequests>;

export function boardRequests(ask: Ask) {
  return {
    list: (project: number, doneShown: number) => request<BoardListAnswer>(ask, `${project}?done=${doneShown}`),
    foundInDone: (project: number, { text, bot, priority, epic }: Filter, shown: number) => request<FilteredDoneAnswer>(ask, `${project}/done?${new URLSearchParams({ text, bot: String(bot), priority, epic: String(epic), shown: String(shown) })}`),
    labels: (keys: readonly string[]) => request<CardLabelsAnswer>(ask, `labels?${new URLSearchParams(keys.slice(0, 100).map((key): [string, string] => ["key", key]))}`),
    card: (project: number, number: number) => request<CardAnswer>(ask, `${project}/cards/${number}`),
    check: (project: number, number: number) => request<CheckAnswer>(ask, `${project}/cards/${number}/check`),
    changeCheck: (project: number, number: number, action: "save" | "remove", body: object) => request<CheckAnswer>(ask, `${project}/cards/${number}/check/${action}`, body),
    create: (project: number, body: object) => request<{ readonly card: CardDetailsView }>(ask, `${project}/cards`, body),
    act: (project: number, number: number, action: string, body: object) => request<{ readonly card: CardDetailsView | null }>(ask, `${project}/cards/${number}/${action}`, body),
    comment: (project: number, number: number, body: object) => request<null>(ask, `${project}/cards/${number}/comment`, body),
    createEpic: (project: number, body: NewEpicRequest) => request<EpicAnswer>(ask, `${project}/epics`, body),
    renameEpic: (project: number, epic: number, body: RenameEpicRequest) => request<EpicAnswer>(ask, `${project}/epics/${epic}/rename`, body),
    removeEpic: (project: number, epic: number) => request<null>(ask, `${project}/epics/${epic}/remove`, {}),
    permissions: (bot: number) => request<BotPermissionsAnswer>(ask, `bots/${bot}/permissions`),
    setStarter: (project: number, bot: number, isStarter: boolean) => request<StarterChangedAnswer>(ask, `bots/${bot}/starter`, { project, isStarter }),
    setOperator: (project: number, bot: number, isOperator: boolean) => request<null>(ask, `bots/${bot}/operator`, { project, isOperator }),
    setOrganizer: (project: number, bot: number, isOrganizer: boolean) => request<null>(ask, `bots/${bot}/organizer`, { project, isOrganizer }),
    setModelChanger: (project: number, bot: number, isModelChanger: boolean) => request<null>(ask, `bots/${bot}/model-changer`, { project, isModelChanger }),
    setRecorder: (project: number, bot: number, isRecorder: boolean) => request<null>(ask, `bots/${bot}/recorder`, { project, isRecorder }),
    setManager: (project: number, bot: number, isManager: boolean) => request<null>(ask, `bots/${bot}/manager`, { project, isManager }),
  };
}
