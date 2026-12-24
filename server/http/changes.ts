import type { ChangesAnswer } from "../../contract/changes.ts";
import type { createChanges } from "../core/tasks/changes.ts";
import { failure } from "./answers.ts";
import type { Route } from "./routes.ts";

export function changesRoutes(changesOf: ReturnType<typeof createChanges>): readonly Route[] {
  return [
    {
      method: "GET",
      pattern: "/api/tasks/:address/changes",
      answer: async ({ parameters, query }) => {
        const changes = await changesOf(parameters.address ?? "", Number(query.get("createdAtMilliseconds"))).catch(() => "unread" as const);
        if (changes === "unread") return failure(502, "changes_failed", "The changes couldn't be read.");
        if (changes === null) return failure(404, "not_found", "This task isn't in the list.");
        return { status: 200, body: changes satisfies ChangesAnswer };
      },
    },
  ];
}
