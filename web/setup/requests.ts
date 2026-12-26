import type { ErrorAnswer } from "../../contract/requests.ts";
import type { WrittenSetupAnswer } from "../../contract/setup-writing.ts";
import type { CreateSetupAnswer, CreateSetupRequest, SetupRefusalDetails, TeamSetupAnswer } from "../../contract/team-setup.ts";
import type { Ask } from "../connection.ts";

export type SetupRefusal = { readonly code: string; readonly message: string; readonly part: SetupRefusalDetails["part"] | null };
export type Asked<Answer> = { readonly kind: "done"; readonly answer: Answer } | { readonly kind: "refused"; readonly refusal: SetupRefusal };

const noAnswer: SetupRefusal = { code: "no_answer", message: "The server didn't answer.", part: null };

export function setupRequests(ask: Ask) {
  async function request<Answer>(path: string, body?: object): Promise<Asked<Answer>> {
    try {
      const response = await ask(`/api/team/setup${path}`, body);
      const answer: unknown = await response.json();
      if (response.ok) return { kind: "done", answer: answer as Answer };
      const { error } = answer as { readonly error: ErrorAnswer["error"] & Partial<SetupRefusalDetails> };
      return { kind: "refused", refusal: { code: error.code, message: error.message, part: error.part ?? null } };
    } catch {
      return { kind: "refused", refusal: noAnswer };
    }
  }

  return {
    read: () => request<TeamSetupAnswer>(""),
    create: (choice: CreateSetupRequest) => request<CreateSetupAnswer>("/create", choice),
    write: () => request<WrittenSetupAnswer>("/file"),
  };
}

export type SetupRequests = ReturnType<typeof setupRequests>;
