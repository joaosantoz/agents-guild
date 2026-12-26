import type { Did } from "../ports/conversations.ts";
import { isInside } from "../ports/folders.ts";
import { flattened } from "../ports/one-line.ts";
import { withoutSecrets } from "./hidden-secrets.ts";

const verbs = { read: "Read", edited: "Edited", wrote: "Wrote", listed: "Listed" } as const;

export const shortPath = (path: string, folder: string): string => (isInside(path, folder) ? path.slice(folder.length + 1) : path);

function textOf(did: Did, folder: string): string {
  if (did.kind === "ran") return `Ran ${did.command}`;
  if (did.kind === "opened") return `Opened ${did.address}`;
  if (did.kind === "searchedWeb") return `Searched the web for "${did.words}"`;
  if (did.kind === "searched") return `Searched "${did.words}"${did.place === null || did.place === folder ? "" : ` in ${shortPath(did.place, folder)}`}`;
  return `${verbs[did.kind]} ${shortPath(did.path, folder)}`;
}

// The page shows 300 bytes. The rest is only for a secret that begins there and to fill the place of a hidden one.
const longestLooked = 600;

// The title is the words of the agent, or else the name of the tool.
export const stepText = ({ title, did }: { readonly title: string; readonly did?: Did }, folder: string): string => withoutSecrets(flattened((did ? textOf(did, folder) : title).slice(0, longestLooked)));
