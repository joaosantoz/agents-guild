import type { AnsweredPermission, AnswerPermissionRequest, PermissionContent } from "../../contract/permission.ts";
import type { ErrorAnswer } from "../../contract/requests.ts";
import type { Ask } from "../connection.ts";
import { postTo, type Sent } from "../team/requests.ts";
import type { PermissionRequests } from "./model.ts";

export function permissionRequests(ask: Ask, bot: number): PermissionRequests {
  const path = `/api/team/bots/${bot}/permission`;
  return {
    read: async (request): Promise<Sent<PermissionContent>> => {
      try {
        const response = await ask(`${path}?${new URLSearchParams({ request })}`);
        if (response.ok) return { kind: "done", answer: (await response.json()) as PermissionContent };
        const { error } = (await response.json()) as ErrorAnswer;
        return { kind: "refused", refusal: { code: error.code, message: error.message, address: null } };
      } catch {
        return { kind: "refused", refusal: { code: "no_answer", message: "The server didn't answer.", address: null } };
      }
    },
    answer: ({ request, input }, decision) => postTo(ask, path, { request, input, decision } satisfies AnswerPermissionRequest, (response) => response.json() as Promise<AnsweredPermission>),
  };
}
