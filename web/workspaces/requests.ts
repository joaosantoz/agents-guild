import type { ErrorAnswer, TurnOffRequest } from "../../contract/requests.ts";
import type { AgentReference } from "../../contract/state.ts";
import type { Ask } from "../connection.ts";

export type Refused = { readonly code: string; readonly message: string };

async function post(ask: Ask, path: string, body: object): Promise<Refused | null> {
  try {
    const response = await ask(path, body);
    if (response.ok) return null;
    const { error } = (await response.json()) as ErrorAnswer;
    return { code: error.code, message: error.message };
  } catch {
    return { code: "no_answer", message: "The server didn't answer. Look at the state of the workspace before you try again." };
  }
}

const pathOf = (name: string, action: "start" | "stop") => `/api/workspaces/${encodeURIComponent(name)}/${action}`;

export const turnOn = (ask: Ask, name: string): Promise<Refused | null> => post(ask, pathOf(name, "start"), {});

export const turnOff = (ask: Ask, name: string, agentsSeen: readonly AgentReference[]): Promise<Refused | null> => post(ask, pathOf(name, "stop"), { agentsSeen } satisfies TurnOffRequest);
