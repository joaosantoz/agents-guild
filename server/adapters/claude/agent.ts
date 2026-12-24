import type { TeamAgent } from "../../core/ports/agent.ts";
import { isRunning, isStartedAs } from "../../core/ports/program.ts";

const statusMark = /^[✳⠀-⣿]\s+/u;

export function createClaude(command: readonly string[]): TeamAgent {
  const program = command[0] ?? "";
  return {
    name: "claude",
    returnsMessageAfterStop: "yes",
    instructionFiles: [{ name: "CLAUDE.md", text: "@AGENTS.md\n" }],
    startCommand: (prompt) => [...command, prompt],
    beginCommand: (conversation) => [...command, "--session-id", conversation],
    resumeCommand: (conversation) => [...command, "--resume", conversation],
    isProgramOf: (terminal) => isStartedAs(terminal, program),
    recognizes: (terminal) => isRunning(terminal, program),
    titleOf: ({ title }) => title.replace(statusMark, "").trim() || null,
  };
}
