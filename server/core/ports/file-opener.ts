// "ownProgram": somebody chose another program for this one file, so nobody knows what would open it.
export type Opening = "opened" | "ownProgram" | "refused";

export interface FileOpener {
  // Gives the real path of a file, already checked, to the program that the system uses for it.
  open(realPath: string): Promise<Opening>;
}
