import type { BrowsersView, RemoveBrowserAnswer, SeenBrowsersRequest } from "../../contract/browsers.ts";
import type { ErrorAnswer } from "../../contract/requests.ts";
import type { Ask } from "../connection.ts";
import { lostText } from "../saving.ts";

export type Reply<Value> = { readonly kind: "done"; readonly answer: Value } | { readonly kind: "refused"; readonly message: string };

async function read<Value>(asked: Promise<Response>): Promise<Reply<Value>> {
  try {
    const response = await asked;
    if (response.status === 204) return { kind: "done", answer: null as Value };
    if (response.ok) return { kind: "done", answer: (await response.json()) as Value };
    return { kind: "refused", message: ((await response.json()) as ErrorAnswer).error.message };
  } catch {
    return { kind: "refused", message: lostText };
  }
}

export const browserRequests = (ask: Ask) => ({
  list: () => read<BrowsersView>(ask("/api/browsers")),
  see: (upTo: number) => read<null>(ask("/api/browsers/seen", { upTo } satisfies SeenBrowsersRequest)),
  remove: (browser: number) => read<RemoveBrowserAnswer>(ask(`/api/browsers/${browser}/remove`, {})),
  removeAll: () => read<RemoveBrowserAnswer>(ask("/api/browsers/remove-all", {})),
});

export type BrowserRequests = ReturnType<typeof browserRequests>;
