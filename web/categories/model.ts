import type { CategoriesAnswer, ChooseCategoryRequest, NameCategoryRequest, OrderCategoriesRequest, ProjectCategoriesView, RemoveCategoryRequest } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { postTo, type Sent } from "../team/requests.ts";
import { refusalText } from "./text.ts";

type Cell<Value> = { value: Value };
export type MakeCell = <Value>(value: Value) => Cell<Value>;

// "at" is what caused the problem: the field of a new name, a category or a bot.
export type Problem = { readonly at: string; readonly text: string };
type Body = NameCategoryRequest | OrderCategoriesRequest | RemoveCategoryRequest | ChooseCategoryRequest;
type WithoutVersion<One> = One extends unknown ? Omit<One, "version"> : never;

export type SendChange = (path: string, body: Body) => Promise<Sent<CategoriesAnswer>>;

export const sendTo = (ask: Ask): SendChange => (path, body) => postTo(ask, `/api/team/${path}`, body, (response) => response.json() as Promise<CategoriesAnswer>);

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

// All the changes of a project share one version, so there is one request at a time.
export function createCategoriesModel({ send, view, wait, cell }: CategoriesOptions) {
  const problem = cell<Problem | null>(null);
  const isSlow = cell(false);
  let isSending = false;
  let answered = 0;
  let requests = 0;

  async function markSlow(): Promise<void> {
    requests += 1;
    const current = requests;
    await wait(slow);
    if (isSending && current === requests) isSlow.value = true;
  }

  async function change(at: string, path: string, body: WithoutVersion<Body>): Promise<boolean> {
    const shown = view();
    if (isSending || !shown) return false;
    isSending = true;
    problem.value = null;
    void markSlow();
    const sent = await send(path, { ...body, version: Math.max(shown.version, answered) } as Body);
    if (sent.kind === "refused") problem.value = { at, text: refusalText(sent.refusal) };
    else {
      answered = sent.answer.version;
      // The next order is made from what the page shows, so the state has to arrive first.
      for (let pauses = 0; pauses < mostPauses && (view()?.version ?? answered) < answered; pauses += 1) await wait(pause);
    }
    isSending = false;
    isSlow.value = false;
    return sent.kind === "done";
  }

  return {
    problem,
    isSlow: isSlow as Readonly<Cell<boolean>>,
    isBusy: (): boolean => isSending,
    create: (name: string) => change("new", `projects/${view()?.project}/categories`, { name }),
    order: (category: number, order: readonly number[]) => change(`category ${category}`, `projects/${view()?.project}/categories/order`, { order }),
    rename: (category: number, name: string) => change(`category ${category}`, `categories/${category}/rename`, { name }),
    remove: (category: number) => change(`category ${category}`, `categories/${category}/remove`, {}),
    choose: (bot: number, category: number | null) => change(`bot ${bot}`, `bots/${bot}/category`, { category }),
  };
}
