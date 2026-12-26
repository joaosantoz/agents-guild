import type { BrowsersView } from "../../contract/browsers.ts";
import type { Entry } from "../entry.ts";
import type { BrowserRequests, Reply } from "./requests.ts";

export type Doing = number | "all" | "seen";
export type BrowsersState = {
  readonly view: BrowsersView | null;
  // The list couldn't be read.
  readonly problem: string | null;
  readonly doing: Doing | null;
  readonly refused: { readonly doing: Doing; readonly message: string } | null;
  // The ones that this page removed, which say so in the Inbox until the user answers.
  readonly removedHere: ReadonlySet<number>;
};

export const noBrowsers: BrowsersState = { view: null, problem: null, doing: null, refused: null, removedHere: new Set() };

type Options = {
  readonly requests: BrowserRequests;
  readonly entry: Pick<Entry, "change" | "during">;
  readonly onChange: (state: BrowsersState) => void;
};

export function createBrowsersModel({ requests, entry, onChange }: Options) {
  let state = noBrowsers;
  let asked = 0;
  const put = (changes: Partial<BrowsersState>) => onChange((state = { ...state, ...changes }));

  // Only the answer to the last question counts.
  async function load(): Promise<void> {
    const own = ++asked;
    const sent = await requests.list();
    if (own !== asked) return;
    put(sent.kind === "done" ? { view: sent.answer, problem: null } : { problem: sent.message });
  }

  // One change at a time, and the next one only with the list as it is after it.
  async function change<Answer>(doing: Doing, request: () => Promise<Reply<Answer>>, done: (answer: Answer) => void): Promise<boolean> {
    if (state.doing !== null) return false;
    put({ doing, refused: null });
    const sent = await request();
    if (sent.kind === "done") done(sent.answer);
    await load();
    put({ doing: null, refused: sent.kind === "refused" ? { doing, message: sent.message } : null });
    return sent.kind === "done";
  }

  const removing = (doing: number | "all", request: BrowserRequests["removeAll"]) =>
    change(doing, () => entry.during(async () => {
      const sent = await request();
      if (sent.kind === "done" && sent.answer.token !== null) entry.change(sent.answer.token);
      return sent;
    }), () => {
      const removed = (state.view?.browsers ?? []).filter(({ id, removedAtMilliseconds }) => removedAtMilliseconds === null && (doing === "all" || id === doing));
      put({ removedHere: new Set([...state.removedHere, ...removed.map(({ id }) => id)]) });
    });

  return {
    load,
    see: (upTo: number) => change("seen", () => requests.see(upTo), () => undefined),
    remove: (browser: number) => removing(browser, () => requests.remove(browser)),
    removeAll: () => removing("all", requests.removeAll),
  };
}

export type BrowsersModel = ReturnType<typeof createBrowsersModel>;
