import { closeSync, lstatSync, mkdirSync, openSync, readSync, type Stats } from "node:fs";

export class TeamDatabaseError extends Error {
  readonly kind: "notOwner" | "folder" | "unreadable" | "missing" | "newer" | "migration" | "copy";

  constructor(kind: TeamDatabaseError["kind"], message: string) {
    super(message);
    this.name = "TeamDatabaseError";
    this.kind = kind;
  }
}

export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export const entryAt = (path: string): Stats | undefined => lstatSync(path, { throwIfNoEntry: false });

export function preparePrivateFolder(path: string): void {
  if (!entryAt(path)) mkdirSync(path, { recursive: true, mode: 0o700 });
  const entry = entryAt(path);
  if (!entry?.isDirectory()) throw new TeamDatabaseError("folder", `${path} is a link or a file. Choose a folder in the configuration`);
  if (entry.uid !== process.getuid?.()) throw new TeamDatabaseError("folder", `${path} belongs to another user. Choose another folder in the configuration`);
  if (entry.mode & 0o077) throw new TeamDatabaseError("folder", `Other users can open ${path}. If the folder is only for the team, run: chmod 700 '${path.replaceAll("'", "'\\''")}'`);
}

export function preparePrivateFile(path: string): void {
  const entry = entryAt(path);
  if (entry && !entry.isFile()) throw new TeamDatabaseError("folder", `${path} isn't a common file`);
  if (!entry) closeSync(openSync(path, "a", 0o600));
}

export function byteAt(path: string, position: number): number | undefined {
  const descriptor = openSync(path, "r");
  try {
    const bytes = Buffer.alloc(1);
    return readSync(descriptor, bytes, 0, 1, position) ? bytes[0] : undefined;
  } finally {
    closeSync(descriptor);
  }
}
