import type { FileProblem } from "./files.ts";

export type CopiedFile = { readonly name: string } & ({ readonly bytes: Uint8Array } | { readonly leftOut: FileProblem });

export type CopiedBot = { readonly id: number; readonly name: string; readonly folder: string; readonly files: readonly CopiedFile[] };

export interface BotCopies {
  // The files are copied only after the database of the day, because they leave with it.
  stateOf(day: string): "waitsForDatabase" | "missing" | "made";
  save(day: string, bots: readonly CopiedBot[]): Promise<void>;
}
