import type { BaseAnswer, ErrorAnswer, NewTaskAnswer, TaskOptions } from "../../contract/requests.ts";
import type { TaskFailure, TaskRequest, Tasks } from "../core/tasks/tasks.ts";
import { failures } from "./answers.ts";
import type { Answer, Route } from "./routes.ts";

const statuses: Readonly<Record<TaskFailure["reason"], number>> = { invalid: 400, notFound: 404, conflict: 409, outside: 502 };

type IdentifiedRequest = { readonly id: string; readonly request: TaskRequest };

function requestOf(body: unknown): IdentifiedRequest | null {
  const { id, machine, repository, baseReference, branch, agent, prompt }: Readonly<Record<string, unknown>> = typeof body === "object" && body !== null ? { ...body } : {};
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id) || (machine !== null && typeof machine !== "string")) return null;
  if (typeof repository !== "string" || typeof baseReference !== "string" || typeof branch !== "string" || typeof agent !== "string" || typeof prompt !== "string") return null;
  return { id, request: { machine, repository, baseReference, branch, agent, prompt } };
}

function failureAnswer({ kind, reason, message, worktreePath }: TaskFailure): Answer {
  const error = { code: `task_${kind}`, message, ...(worktreePath === null ? {} : { worktreePath }), ...(kind === "unconfirmed" ? { isUnconfirmed: true as const } : {}) };
  return { status: statuses[reason], body: { error } satisfies ErrorAnswer };
}

export function taskRoutes(tasks: Tasks, options: TaskOptions): readonly Route[] {
  return [
    { method: "GET", pattern: "/api/tasks/options", answer: () => ({ status: 200, body: options }) },
    {
      method: "GET",
      pattern: "/api/repositories/:name/base",
      answer: async ({ parameters, query }) => {
        const base = await tasks.findBase(query.get("machine"), parameters.name ?? "", query.get("reference") ?? "");
        return "kind" in base ? failureAnswer(base) : { status: 200, body: base satisfies BaseAnswer };
      },
    },
    {
      method: "POST",
      pattern: "/api/tasks",
      answer: async ({ body }) => {
        const identified = requestOf(body);
        if (!identified) return failures.invalidBody;
        const result = await tasks.start(identified.id, identified.request);
        if (result.kind !== "started") return failureAnswer(result);
        return { status: 201, body: { address: result.address, worktreePath: result.worktreePath } satisfies NewTaskAnswer };
      },
    },
  ];
}
