import type { ApplicationState } from "../contract/state.ts";
import type { Connection } from "./connection.ts";

export function noticesOf(connection: Connection, state: ApplicationState | null): readonly string[] {
  const lastKnown = state ? " The page shows the last known state." : "";
  if (connection === "refused") return [`This address isn't valid. Open the one that the server showed when it started.${lastKnown}`];
  if (connection === "reconnecting") return [`The server isn't answering. Reconnecting.${lastKnown}`];
  if (!state) return [];
  return [
    ...(state.terminals === "reconnecting" ? ["hc isn't answering. Reconnecting. The page shows the last known state."] : []),
    ...(state.coder.kind === "unavailable" ? [state.coder.instruction] : []),
  ];
}

// Without the server or without hc, the page shows the last known state, which may be wrong by now.
export const knowsAgents = (connection: Connection, state: ApplicationState | null): boolean => connection === "connected" && state?.terminals === "connected";
