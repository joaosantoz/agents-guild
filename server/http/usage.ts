import type { UsageView } from "../../contract/usage.ts";
import type { UsageReadings } from "../core/team/usage.ts";
import { failure } from "./answers.ts";
import type { Route } from "./routes.ts";

const projectNotFound = failure(404, "project_not_found", "This project doesn't exist.");
const unreadable = failure(503, "usage_unreadable", "The numbers of the team can't be read.");

export function usageRoute(usage: UsageReadings): Route {
  return {
    method: "GET",
    pattern: "/api/usage",
    answer: async ({ query }) => {
      const project = query.get("project");
      if (project !== null && !/^[1-9]\d{0,14}$/.test(project)) return projectNotFound;
      const read = await usage.read(project === null ? null : Number(project)).catch(() => "unreadable" as const);
      if (read === "unreadable") return unreadable;
      return read ? { status: 200, body: read satisfies UsageView } : projectNotFound;
    },
  };
}
