import type { Agent } from "../../core/ports/agent.ts";
import { isRunning, isStartedAs } from "../../core/ports/program.ts";

const titlePrefix = "⛬ ";

export function createDroid(command: readonly string[]): Agent {
  const program = command[0] ?? "";
  return {
    name: "droid",
    returnsMessageAfterStop: "unknown",
    startCommand: (prompt) => [...command, prompt],
    isProgramOf: (terminal) => isStartedAs(terminal, program),
    recognizes: (terminal) => isRunning(terminal, program),
    titleOf: ({ title }) => (title.startsWith(titlePrefix) ? title.slice(titlePrefix.length) : title).trim() || null,
  };
}
