type WithFolder = { readonly folder: string };

const holds = (folder: string, path: string): boolean => path === folder || path.startsWith(folder.endsWith("/") ? folder : `${folder}/`);

// The bot whose folder has this whole path. A folder can be inside the one of another bot, and the deepest is the owner.
export function ownerOf<Bot extends WithFolder>(path: string, bots: readonly Bot[]): Bot | undefined {
  return bots.filter(({ folder }) => holds(folder, path)).toSorted((one, other) => other.folder.length - one.folder.length)[0];
}
