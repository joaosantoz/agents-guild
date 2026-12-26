import type { BotPermissionsAnswer, StarterChangedAnswer } from "../../contract/board.ts";
import type { BoardPage } from "../core/team/board-page.ts";
import { failure, failures } from "./answers.ts";
import type { Answer, Route } from "./routes.ts";

const botNotFound = failure(404, "bot_not_found", "This bot isn't in the project.");
const refusals = { notFound: botNotFound, botBeingRemoved: failure(409, "bot_being_removed", "This bot is being removed.") } as const;

const isNumber = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;

function changed(result: ReturnType<BoardPage["setStarter"]>): Answer {
  if (result.kind !== "changed") return refusals[result.kind];
  return { status: 200, body: { cancelled: result.cancelled, goesOn: result.goesOn } satisfies StarterChangedAnswer };
}

export function botPermissionRoutes(page: Pick<BoardPage, "permissions">): readonly Route[] {
  return [
    {
      method: "GET",
      pattern: "/api/board/bots/:id/permissions",
      answer: ({ parameters: { id } }) => {
        const bot = Number(id);
        const permissions = isNumber(bot) ? page.permissions(bot) : null;
        return permissions ? { status: 200, body: permissions satisfies BotPermissionsAnswer } : botNotFound;
      },
    },
  ];
}

const operatorAnswers = { changed: { status: 204 }, notFound: botNotFound, botBeingRemoved: refusals.botBeingRemoved } as const satisfies Readonly<Record<string, Answer>>;

function permissionRoute(action: string, field: string, set: (project: number, bot: number, isGiven: boolean) => keyof typeof operatorAnswers): Route {
  return {
    method: "POST",
    pattern: `/api/board/bots/:id/${action}`,
    answer: ({ parameters: { id }, body }) => {
      const bot = Number(id);
      const { project, [field]: isGiven }: Readonly<Record<string, unknown>> = typeof body === "object" && body !== null ? { ...body } : {};
      if (!isNumber(project) || typeof isGiven !== "boolean") return failures.invalidBody;
      return isNumber(bot) ? operatorAnswers[set(project, bot, isGiven)] : botNotFound;
    },
  };
}

export const botOperatorRoutes = (page: Pick<BoardPage, "setOperator">): readonly Route[] => [permissionRoute("operator", "isOperator", page.setOperator)];

export const botOrganizerRoutes = (page: Pick<BoardPage, "setOrganizer">): readonly Route[] => [permissionRoute("organizer", "isOrganizer", page.setOrganizer)];

export const botModelChangerRoutes = (page: Pick<BoardPage, "setModelChanger">): readonly Route[] => [permissionRoute("model-changer", "isModelChanger", page.setModelChanger)];

export const botRecorderRoutes = (page: Pick<BoardPage, "setRecorder">): readonly Route[] => [permissionRoute("recorder", "isRecorder", page.setRecorder)];

// The page asks the user to confirm before it gives the permission.
export function botStartRoutes(page: Pick<BoardPage, "setStarter">): readonly Route[] {
  return [
    {
      method: "POST",
      pattern: "/api/board/bots/:id/starter",
      answer: ({ parameters: { id }, body }) => {
        const bot = Number(id);
        const { project, isStarter }: Readonly<Record<string, unknown>> = typeof body === "object" && body !== null ? { ...body } : {};
        if (!isNumber(project) || typeof isStarter !== "boolean") return failures.invalidBody;
        return isNumber(bot) ? changed(page.setStarter(project, bot, isStarter)) : botNotFound;
      },
    },
  ];
}
