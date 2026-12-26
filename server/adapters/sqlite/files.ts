import { closeSync, lstatSync, mkdirSync, openSync, readlinkSync, readSync, type Stats } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";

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

const inShell = (path: string): string => `'${path.replaceAll("'", "'\\''")}'`;

// As the limit of Linux, for links that make a circle.
const mostLinks = 40;

type Place = { readonly path: string; readonly entry: Stats };

// Every folder and link that the system goes through to reach the path, until one that doesn't exist yet. A ".." counts from where a link led.
function placesTo(path: string): readonly Place[] {
  const places: Place[] = [{ path: "/", entry: lstatSync("/") }];
  let links = 0;
  let folder = "/";
  let names = path.split("/");
  while (names.length) {
    const [name = "", ...rest] = names;
    const place = join(folder, name);
    const entry = entryAt(place);
    if (!entry) return places;
    places.push({ path: place, entry });
    const target = entry.isSymbolicLink() ? readlinkSync(place) : null;
    links += Number(target !== null);
    if (links > mostLinks) throw new TeamDatabaseError("folder", `${path} has too many links. Choose another folder in the configuration`);
    if (target === null) folder = place;
    if (target !== null && isAbsolute(target)) folder = "/";
    names = target === null ? rest : [...target.split("/"), ...rest];
  }
  return places;
}

export type Account = { readonly user: number; readonly system: NodeJS.Platform };

// On macOS, who is in the group admin can become root. On Linux, a group with the number of the user is usually only of the user.
const isTrustedGroup = (group: number, { user, system }: Account): boolean => group === 0 || group === (system === "darwin" ? 80 : user);

// In a folder such as /tmp, the system lets nobody rename or delete what is of another user.
export function canOthersWrite({ mode, gid }: Pick<Stats, "mode" | "gid">, account: Account): boolean {
  if (mode & 0o1000) return false;
  return (mode & 0o002) !== 0 || ((mode & 0o020) !== 0 && !isTrustedGroup(gid, account));
}

// Who can write in a folder above can put another one in the place of this.
function refuseOthersAbove(path: string): void {
  const account = { user: process.getuid?.() ?? 0, system: process.platform };
  for (const { path: place, entry } of placesTo(dirname(path))) {
    if (entry.uid !== 0 && entry.uid !== account.user) throw new TeamDatabaseError("folder", `${place}, on the way to ${path}, belongs to another user. Choose another folder in the configuration`);
    if (!entry.isSymbolicLink() && canOthersWrite(entry, account)) throw new TeamDatabaseError("folder", `Other users can write in ${place}, and so put another folder in the place of ${path}. Run: ${entry.uid === account.user ? "" : "sudo "}chmod go-w ${inShell(place)}`);
  }
}

export function preparePrivateFolder(path: string): void {
  refuseOthersAbove(path);
  if (!entryAt(path)) {
    mkdirSync(path, { recursive: true, mode: 0o700 });
    refuseOthersAbove(path);
  }
  const entry = entryAt(path);
  if (!entry?.isDirectory()) throw new TeamDatabaseError("folder", `${path} is a link or a file. Choose a folder in the configuration`);
  if (entry.uid !== process.getuid?.()) throw new TeamDatabaseError("folder", `${path} belongs to another user. Choose another folder in the configuration`);
  if (entry.mode & 0o077) throw new TeamDatabaseError("folder", `Other users can open ${path}. If the folder is only for the team, run: chmod 700 ${inShell(path)}`);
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
