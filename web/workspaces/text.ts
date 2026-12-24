import type { WorkspaceView } from "../../contract/state.ts";

const texts: Readonly<Record<WorkspaceView["state"], string>> = {
  starting: "Starting",
  running: "Running",
  stopping: "Stopping",
  stopped: "Stopped",
  failed: "Failed",
  deleting: "Deleting",
  unknown: "Unknown state",
};

export const stateText = (state: WorkspaceView["state"]): string => texts[state];
