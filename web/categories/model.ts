import type { CategoriesAnswer, ChooseCategoryRequest, NameCategoryRequest, OrderCategoriesRequest, ProjectCategoriesView, RemoveCategoryRequest, UndoChangeRequest } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { undoRefusal } from "../team/changes.ts";
import { postTo, type Sent } from "../team/requests.ts";
import { categoryOf } from "./groups.ts";
import { notMadeText, refusalText } from "./text.ts";

type Cell<Value> = { value: Value };
export type MakeCell = <Value>(value: Value) => Cell<Value>;

// "at" is what caused the problem: the field of a new name, a category, a bot or the undo.
export type Problem = { readonly at: string; readonly text: string };
type Body = NameCategoryRequest | OrderCategoriesRequest | RemoveCategoryRequest | ChooseCategoryRequest | UndoChangeRequest;
type WithoutVersion<One> = One extends unknown ? Omit<One, "version"> : never;

export type SendChange = (path: string, body: Body) => Promise<Sent<CategoriesAnswer>>;

// The undo answers without a body, and it also makes the next version.
const answerOf = async (response: Response, { version }: Body): Promise<CategoriesAnswer> => (response.status === 204 ? { version: version + 1 } : ((await response.json()) as CategoriesAnswer));

export const sendTo = (ask: Ask): SendChange => (path, body) => postTo(ask, `/api/team/${path}`, body, (response) => answerOf(response, body));

export type CategoriesOptions = {
  readonly send: SendChange;
  readonly view: () => ProjectCategoriesView | null;
  readonly wait: (milliseconds: number) => Promise<void>;
  readonly cell: MakeCell;
};

export type CategoriesModel = ReturnType<typeof createCategoriesModel>;

const pause = 50;
const mostPauses = 40;
const slow = 1000;

// All the changes of a project share one version, so there is one request at a time. The category of a bot waits for its turn, and any other change does nothing meanwhile.
export function createCategoriesModel({ send, view, wait, cell }: CategoriesOptions) {
  const problem = cell<Problem | null>(null);
  const isSlow = cell(false);
  // What the page shows for a bot until the state has it.
  const choices = cell<ReadonlyMap<number, number | null>>(new Map());
  const waiting = new Map<number, number | null>();
  let isSending = false;
  let answered = 0;
  let requests = 0;

  async function markSlow(): Promise<void> {
    requests += 1;
    const current = requests;
    await wait(slow);
    if (isSending && current === requests) isSlow.value = true;
  }

  function refuse(at: string, text: string): void {
    const stopped = [...waiting.keys()].map((bot) => `bot ${bot}`);
    waiting.clear();
    choices.value = new Map([...choices.value].filter(([bot]) => ![at, ...stopped].includes(`bot ${bot}`)));
    problem.value = { at, text: stopped.length ? `${text} ${notMadeText}` : text };
  }

  async function post(at: string, path: string, body: WithoutVersion<Body>): Promise<boolean> {
    problem.value = null;
    void markSlow();
    const sent = await send(path, { ...body, version: Math.max(view()?.version ?? 0, answered) } as Body);
    requests += 1;
    isSlow.value = false;
    if (sent.kind === "done") answered = sent.answer.version;
    else refuse(at, at === "undo" ? undoRefusal(sent.refusal, "the categories") : refusalText(sent.refusal));
    return sent.kind === "done";
  }

  // The next order is made from what the page shows, so the state has to arrive first.
  async function arrival(): Promise<void> {
    for (let pauses = 0; pauses < mostPauses && (view()?.version ?? answered) < answered; pauses += 1) await wait(pause);
  }

  async function sendWaiting(): Promise<void> {
    while (waiting.size) {
      for (const [bot, category] of waiting) {
        waiting.delete(bot);
        await post(`bot ${bot}`, `bots/${bot}/category`, { category });
      }
      await arrival();
    }
    choices.value = new Map();
    isSending = false;
  }

  async function change(at: string, path: string, body: WithoutVersion<Body>): Promise<boolean> {
    if (isSending || !view()) return false;
    isSending = true;
    const isDone = await post(at, path, body);
    if (isDone) await arrival();
    void sendWaiting();
    return isDone;
  }

  async function choose(bot: number, category: number | null): Promise<void> {
    if (!view()) return;
    choices.value = new Map([...choices.value, [bot, category]]);
    waiting.delete(bot);
    waiting.set(bot, category);
    if (isSending) return;
    isSending = true;
    await sendWaiting();
  }

  return {
    problem,
    isSlow: isSlow as Readonly<Cell<boolean>>,
    isBusy: (): boolean => isSending,
    // The category that the page shows for a bot.
    shownOf: (bot: number): number | null => {
      const choice = choices.value.get(bot);
      return choice === undefined ? (categoryOf(view()?.categories ?? [], bot)?.id ?? null) : choice;
    },
    create: (name: string) => change("new", `projects/${view()?.project}/categories`, { name }),
    order: (category: number, order: readonly number[]) => change(`category ${category}`, `projects/${view()?.project}/categories/order`, { order }),
    rename: (category: number, name: string) => change(`category ${category}`, `categories/${category}/rename`, { name }),
    undo: (id: number) => change("undo", `changes/${id}/undo`, {}),
    remove: (category: number) => change(`category ${category}`, `categories/${category}/remove`, {}),
    choose,
  };
}
