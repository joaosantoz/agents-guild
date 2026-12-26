import type { ErrorAnswer } from "../../contract/requests.ts";
import type { SavedMessageAnswer, SearchAnswer, SearchChoice } from "../../contract/search.ts";
import type { Ask } from "../connection.ts";

export type Sent<Answer> = { readonly kind: "done"; readonly answer: Answer } | { readonly kind: "refused"; readonly message: string };

const noAnswer = "The server didn't answer.";

export function searchRequests(ask: Ask) {
  async function request<Answer>(path: string): Promise<Sent<Answer>> {
    try {
      const response = await ask(`/api/search/${path}`);
      const answer: unknown = await response.json();
      return response.ok ? { kind: "done", answer: answer as Answer } : { kind: "refused", message: (answer as ErrorAnswer).error.message };
    } catch {
      return { kind: "refused", message: noAnswer };
    }
  }

  return {
    find: (project: number, text: string, only: SearchChoice | null) => request<SearchAnswer>(`${project}?${new URLSearchParams({ text, ...(only && { only }) })}`),
    message: (project: number, bot: number, message: number) => request<SavedMessageAnswer>(`${project}/messages/${message}?bot=${bot}`),
  };
}

export type SearchRequests = ReturnType<typeof searchRequests>;
