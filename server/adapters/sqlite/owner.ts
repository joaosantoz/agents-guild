import { DatabaseSync } from "node:sqlite";
import { messageOf, preparePrivateFile, TeamDatabaseError } from "./files.ts";

const busy = 5;

export function becomeOwner(path: string): DatabaseSync {
  preparePrivateFile(path);
  const owner = new DatabaseSync(path, { timeout: 0 });
  try {
    owner.exec("begin exclusive");
    return owner;
  } catch (error) {
    owner.close();
    const isBusy = error instanceof Error && "errcode" in error && error.errcode === busy;
    throw new TeamDatabaseError(isBusy ? "notOwner" : "unreadable", isBusy ? "Another server already runs this team" : `${path} can't be read: ${messageOf(error)}`);
  }
}
