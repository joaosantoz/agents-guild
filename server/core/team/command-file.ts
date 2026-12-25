export const commandFileOf = (folder: string): string => `${folder}/bin/guild`;

// Its name until the command became "guild".
export const oldCommandFileOf = (folder: string): string => `${folder}/bin/team`;

// The command isn't on the PATH of the bots, so each text that gives them a line to run needs the whole path.
export const inShell = (path: string): string => `'${path.replaceAll("'", String.raw`'\''`)}'`;

// The agent gives this line to `sh -c`. In dash, without `exec` the shell stays between the agent and the hook, and the server accepts only a direct child.
export const permissionHookOf = (folder: string): string => `exec ${inShell(commandFileOf(folder))} permission`;
