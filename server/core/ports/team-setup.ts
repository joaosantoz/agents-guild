import type { FolderState } from "./folders.ts";

export type SetupBytes = { readonly kind: "read"; readonly bytes: Uint8Array; readonly digest: string } | { readonly kind: "missing" | "brokenLink" | "notAFile" | "tooLarge" } | { readonly kind: "unreadable"; readonly code: string };
export type FolderHere = FolderState | { readonly realPath: string; readonly kind: "unreadable" };

export interface SetupFiles {
  read(path: string, largest: number): Promise<SetupBytes>;
  stateOf(folder: string): Promise<FolderHere>;
}

export type SetupFile = {
  readonly projects: readonly { readonly name: string; readonly cardPrefix: string; readonly categories: readonly string[] }[];
  readonly bots: readonly {
    readonly project: string;
    readonly name: string;
    readonly category: string | null;
    readonly description: string;
    readonly agent: string;
    readonly folder: string;
    readonly model: { readonly name: string; readonly effort: string } | null;
    readonly class: string | null;
    readonly color: string | null;
    // The name of a bot of the same project, in the file or not. Left out in a file that says nothing about leads.
    readonly lead?: string | null;
  }[];
};
