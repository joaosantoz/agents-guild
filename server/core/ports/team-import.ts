import type { FileCard, FileChange, FileEpic, FileNote, FileRun, TeamFile } from "./team-file.ts";

export type ImportedChange = { readonly change: FileChange; readonly isMadeUp: boolean };
export type ImportedRun = Omit<FileRun, "state" | "endedAt"> & { readonly state: Exclude<FileRun["state"], "open">; readonly endedAt: number };

// "newestAt" is the date of what the file has without one, such as the Check and the waits.
export type ImportedCard = Omit<FileCard, "history" | "runs"> & { readonly history: readonly ImportedChange[]; readonly runs: readonly ImportedRun[]; readonly newestAt: number };

// "sameAs" is what tells if two of them are equal.
export type ImportedTeam = Omit<TeamFile, "cards" | "epics" | "notes"> & {
  readonly cards: readonly ImportedCard[];
  readonly epics: readonly (FileEpic & { readonly sameAs: string })[];
  readonly notes: readonly (FileNote & { readonly sameAs: string })[];
};

export const importedKinds = ["projects", "categories", "bots", "removed bots", "epics", "cards", "lines of history", "runs", "waits between cards", "Checks", "rooms", "removed rooms", "messages", "deliveries that arrived", "deliveries cancelled", "notes", "removed notes", "lines of history made up", "sessions made up"] as const;
export type ImportedCounts = Readonly<Record<(typeof importedKinds)[number], number>>;

export const importedReason = "imported";
// The mark of a delivery that arrived before the import.
export const importedMark = (delivery: number): string => `${importedReason}-${delivery}`;
export const notDelivered = "not delivered before the import";

export interface TeamImport {
  // Saves everything, gives the numbers of the database, and keeps it only when "accept" says so.
  bring(team: ImportedTeam, accept: (saved: ImportedCounts) => Promise<boolean>): Promise<"notEmpty" | "saved" | "undone">;
}
