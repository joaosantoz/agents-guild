const agents: Readonly<Record<string, string>> = { claude: "Claude Code", droid: "Droid", devin: "Devin" };

export const agentName = (agent: string): string => agents[agent] ?? agent;

export function listText(names: readonly string[]): string {
  if (names.length < 2) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
