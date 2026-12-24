import type { SearchAnswer } from "../../contract/search.ts";
import type { Search, Searched } from "../core/team/search.ts";
import { failure } from "./answers.ts";
import type { Answer, Route } from "./routes.ts";

const projectNotFound = failure(404, "project_not_found", "This project doesn't exist.");

const reasons: Readonly<Record<Extract<Searched, { kind: "unavailable" }>["problem"], string>> = {
  damaged: "its index is damaged",
  otherTeam: "its index was made from another database",
  noSpace: "the disk is full",
  noPermission: "the server can't read or write search.db or a file beside it",
  notAFile: "search.db or a file beside it is a link or a folder",
  other: "its index can't be used",
};

const idIn = (text = ""): number | null => (/^[1-9]\d{0,14}$/.test(text) ? Number(text) : null);

function answerTo(search: Search, project: number, text: string): Answer {
  const found = search.find(project, text);
  if (found.kind === "projectNotFound") return projectNotFound;
  if (found.kind === "unavailable") return failure(503, "search_unavailable", `The search doesn't work now, because ${reasons[found.problem]}. Everything else goes on. A new search after a minute tries again.`);
  const { results, hasMore, isComplete } = found;
  return { status: 200, body: { text, results, hasMore, isComplete } satisfies SearchAnswer };
}

export function searchRoute(search: Search): Route {
  return {
    method: "GET",
    pattern: "/api/search/:project",
    answer: ({ parameters, query }) => {
      const project = idIn(parameters["project"]);
      return project ? answerTo(search, project, query.get("text") ?? "") : projectNotFound;
    },
  };
}
