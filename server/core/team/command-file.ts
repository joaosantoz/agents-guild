export const commandFileOf = (folder: string): string => `${folder}/bin/team`;

// The command isn't on the PATH of the bots, so each text that gives them a line to run needs the whole path.
export const inShell = (path: string): string => `'${path.replaceAll("'", String.raw`'\''`)}'`;
