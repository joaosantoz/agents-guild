import type { TeamAgent } from "../../core/ports/agent.ts";
import { isRunning, isStartedAs } from "../../core/ports/program.ts";

const statusMark = /^[✳⠀-⣿]\s+/u;

const startsShellCommand = "!";

export function createClaude(command: readonly string[]): TeamAgent {
  const program = command[0] ?? "";
  return {
    name: "claude",
    returnsMessageAfterStop: "yes",
    instructionFiles: [{ name: "CLAUDE.md", text: "@AGENTS.md\n" }],
    startCommand: (prompt) => [...command, prompt],
    beginCommand: (conversation) => [...command, "--session-id", conversation],
    resumeCommand: (conversation) => [...command, "--resume", conversation],
    asTyped: (text) => (text.startsWith(startsShellCommand) ? ` ${text}` : text),
    isProgramOf: (terminal) => isStartedAs(terminal, program),
    recognizes: (terminal) => isRunning(terminal, program),
    titleOf: ({ title }) => title.replace(statusMark, "").trim() || null,
  };
}
