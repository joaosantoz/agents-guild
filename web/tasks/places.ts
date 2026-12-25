import type { TaskOptions } from "../../contract/requests.ts";
import type { WorkspaceView } from "../../contract/state.ts";

export type Place = { readonly machine: string | null; readonly name: string };

export function placesFor(options: TaskOptions, workspaces: readonly WorkspaceView[]): readonly Place[] {
  if (options.runsOnThisComputer) return [{ machine: null, name: "This computer" }];
  return workspaces.filter(({ acceptsTasks }) => acceptsTasks).map(({ machine, name }) => ({ machine, name }));
}

// With Coder, each place is one of its workspaces.
export const placeLabel = ({ runsOnThisComputer }: TaskOptions): string => (runsOnThisComputer ? "Computer" : "Workspace");

export function basePath(repository: string, machine: string | null, reference: string): string {
  const query = new URLSearchParams({ reference, ...(machine === null ? {} : { machine }) });
  return `/api/repositories/${encodeURIComponent(repository)}/base?${query}`;
}
