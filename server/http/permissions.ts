import type { AnsweredPermission, AnswerPermissionRequest, PermissionContent } from "../../contract/permission.ts";
import type { Permissions } from "../core/team/permissions.ts";
import { failure, failures } from "./answers.ts";
import type { Answer, Route } from "./routes.ts";
import { botNotFound, uuid, wholeNumber } from "./team.ts";

const pattern = "/api/team/bots/:id/permission";
const notOpen = failure(409, "permission_closed", "This request isn't open here anymore. Look at the terminal.");
const anotherInput = failure(409, "permission_changed", "This isn't the request that the page showed. Nothing was sent.");

function answerIn(body: unknown): AnswerPermissionRequest | null {
  const { request, input, decision }: Readonly<Record<string, unknown>> = typeof body === "object" && body !== null ? { ...body } : {};
  if (typeof request !== "string" || !uuid.test(request) || typeof input !== "string") return null;
  return decision === "allow" || decision === "deny" ? { request, input, decision } : null;
}

export const ofBot = (answer: (bot: number, given: { readonly query: URLSearchParams; readonly body: unknown }) => Answer): Route["answer"] => ({ parameters: { id = "" }, query, body }) =>
  wholeNumber.test(id) ? answer(Number(id), { query, body }) : botNotFound;

export function permissionRoutes(permissions: Pick<Permissions, "textOf" | "answer">): readonly Route[] {
  return [
    {
      method: "GET",
      pattern,
      answer: ofBot((bot, { query }) => {
        const content = permissions.textOf(bot, query.get("request") ?? "");
        return content ? { status: 200, body: content satisfies PermissionContent } : notOpen;
      }),
    },
    {
      method: "POST",
      pattern,
      answer: ofBot((bot, { body }) => {
        const given = answerIn(body);
        if (!given) return failures.invalidBody;
        const result = permissions.answer(bot, given.request, given.input, given.decision);
        if (result.kind === "anotherInput") return anotherInput;
        return { status: 200, body: (result.kind === "alreadyAnswered" ? result : { kind: result.kind }) satisfies AnsweredPermission };
      }),
    },
  ];
}
