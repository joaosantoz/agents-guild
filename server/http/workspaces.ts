import type { AgentReference } from "../../contract/state.ts";
import type { LiveWorkspaces, Refusal } from "../core/workspaces/live.ts";
import { failure, failures } from "./answers.ts";
import type { Answer, Route } from "./routes.ts";

type Turns = Pick<LiveWorkspaces, "turnOn" | "turnOff">;

const answers: Readonly<Record<Refusal, Answer>> = {
  notFound: failure(404, "workspace_not_found", "Coder doesn't list this workspace anymore."),
  wrongState: failure(409, "wrong_state", "The state of this workspace changed. Look at it again."),
  inProgress: failure(409, "in_progress", "This workspace is already being turned on or off."),
  listUnavailable: failure(503, "coder_unavailable", "Coder didn't say how this workspace is, so nothing was done."),
  creatingTask: failure(409, "creating_task", "A task is being created in this workspace. Wait for it to start."),
  newAgents: failure(409, "new_agents", "Another agent may be working in this workspace. Look at the list again."),
};

async function answerOf(refusal: Promise<Refusal | null> | undefined): Promise<Answer> {
  if (!refusal) return answers.listUnavailable;
  const reason = await refusal;
  return reason ? answers[reason] : { status: 202 };
}

function isReference(value: unknown): value is AgentReference {
  return typeof value === "object" && value !== null && "address" in value && typeof value.address === "string" && "createdAtMilliseconds" in value && typeof value.createdAtMilliseconds === "number";
}

function agentsSeenIn(body: unknown): readonly AgentReference[] | null {
  if (typeof body !== "object" || body === null || !("agentsSeen" in body) || !Array.isArray(body.agentsSeen)) return null;
  return body.agentsSeen.every(isReference) ? body.agentsSeen : null;
}

export function workspaceRoutes(workspaces: () => Turns | null): readonly Route[] {
  return [
    { method: "POST", pattern: "/api/workspaces/:name/start", answer: ({ parameters }) => answerOf(workspaces()?.turnOn(parameters.name ?? "")) },
    {
      method: "POST",
      pattern: "/api/workspaces/:name/stop",
      answer: ({ parameters, body }) => {
        const seen = agentsSeenIn(body);
        return seen ? answerOf(workspaces()?.turnOff(parameters.name ?? "", seen)) : failures.invalidBody;
      },
    },
  ];
}
