import type { BoardPage } from "../core/team/board-page.ts";
import { failures } from "./answers.ts";
import type { Answer, Route } from "./routes.ts";

const done: Answer = { status: 204 };

const isNumber = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;

// Closed: main.ts leaves it out until the page asks the user to confirm.
export function botStartRoutes(page: Pick<BoardPage, "setStarter">): readonly Route[] {
  return [
    {
      method: "POST",
      pattern: "/api/board/bots/:id/starter",
      answer: ({ parameters: { id }, body }) => {
        const bot = Number(id);
        const { project, isStarter }: Readonly<Record<string, unknown>> = typeof body === "object" && body !== null ? { ...body } : {};
        if (!isNumber(project) || typeof isStarter !== "boolean") return failures.invalidBody;
        return isNumber(bot) && page.setStarter(project, bot, isStarter) === "changed" ? done : failures.notFound;
      },
    },
  ];
}
