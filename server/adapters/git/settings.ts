export type Setting = readonly [string, string];

// The file watcher and the hooks of the folder. The hooks of the configuration have names, and hooksPath doesn't turn them off.
export const programsOff: readonly Setting[] = [["core.fsmonitor", "false"], ["core.hooksPath", "/dev/null"]];

// It ends with 1 when there is none.
export const listPrograms = ["config", "--null", "--name-only", "--get-regexp", "^(filter|hook)\\."];

export function namesIn(section: "filter" | "hook", listed: string): readonly string[] {
  const keys = listed.split("\0").filter((key) => key.startsWith(`${section}.`) && key.lastIndexOf(".") > section.length);
  return [...new Set(keys.map((key) => key.slice(section.length + 1, key.lastIndexOf("."))))];
}

export const namedHooksOff = (listed: string): readonly Setting[] => namesIn("hook", listed).map((name) => [`hook.${name}.enabled`, "false"]);

// As variables and not with -c, because a name can have "=".
export const variablesOf = (settings: readonly Setting[]): readonly string[] => [`GIT_CONFIG_COUNT=${settings.length}`, ...settings.flatMap(([key, value], index) => [`GIT_CONFIG_KEY_${index}=${key}`, `GIT_CONFIG_VALUE_${index}=${value}`])];
