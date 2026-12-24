import type { MessageAnswer, StopAnswer } from "../../contract/requests.ts";
import type { Messages } from "../core/messages/messages.ts";
import { failures } from "./answers.ts";
import type { Route } from "./routes.ts";

function fieldsOf(body: unknown): Readonly<Record<string, unknown>> {
  return typeof body === "object" && body !== null ? { ...body } : {};
}

export function messageRoutes(messages: Messages): readonly Route[] {
  return [
    {
      method: "POST",
      pattern: "/api/agents/:address/messages",
      answer: async ({ parameters, body }) => {
        const { id, createdAtMilliseconds, text } = fieldsOf(body);
        if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id) || typeof createdAtMilliseconds !== "number" || typeof text !== "string") return failures.invalidBody;
        const outcome = await messages.send({ id, address: parameters.address ?? "", createdAtMilliseconds, text });
        return { status: 200, body: outcome satisfies MessageAnswer };
      },
    },
    {
      method: "POST",
      pattern: "/api/agents/:address/stop",
      answer: async ({ parameters, body }) => {
        const { createdAtMilliseconds } = fieldsOf(body);
        if (typeof createdAtMilliseconds !== "number") return failures.invalidBody;
        return { status: 200, body: (await messages.stop(parameters.address ?? "", createdAtMilliseconds)) satisfies StopAnswer };
      },
    },
    {
      method: "POST",
      pattern: "/api/agents/:address/release",
      answer: ({ parameters, body }) => {
        const { createdAtMilliseconds } = fieldsOf(body);
        if (typeof createdAtMilliseconds !== "number") return failures.invalidBody;
        messages.release(parameters.address ?? "", createdAtMilliseconds);
        return { status: 204 };
      },
    },
  ];
}
