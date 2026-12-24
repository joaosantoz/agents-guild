import type { ErrorAnswer, TurnOffRequest } from "../../contract/requests.ts";
import type { AgentReference } from "../../contract/state.ts";

export type Refused = { readonly code: string; readonly message: string };

type Send = (path: string, options: { readonly method: string; readonly headers: Record<string, string>; readonly body: string }) => Promise<Pick<Response, "ok" | "json">>;

async function post(send: Send, token: string, path: string, body: object): Promise<Refused | null> {
  try {
    const response = await send(path, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (response.ok) return null;
    const { error } = (await response.json()) as ErrorAnswer;
    return { code: error.code, message: error.message };
  } catch {
    return { code: "no_answer", message: "The server didn't answer. Look at the state of the workspace before you try again." };
  }
}

const pathOf = (name: string, action: "start" | "stop") => `/api/workspaces/${encodeURIComponent(name)}/${action}`;

export const turnOn = (send: Send, token: string, name: string): Promise<Refused | null> => post(send, token, pathOf(name, "start"), {});

export const turnOff = (send: Send, token: string, name: string, agentsSeen: readonly AgentReference[]): Promise<Refused | null> => post(send, token, pathOf(name, "stop"), { agentsSeen } satisfies TurnOffRequest);
