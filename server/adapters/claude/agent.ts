import type { TeamAgent } from "../../core/ports/agent.ts";
import type { ChosenModel } from "../../core/ports/models.ts";
import { isRunning, isStartedAs } from "../../core/ports/program.ts";

const statusMark = /^[✳⠀-⣿]\s+/u;

const startsShellCommand = "!";

// The last option wins, so the choice of the user wins over the command of the configuration.
const optionsFor = (choice?: ChosenModel | null): readonly string[] => (choice ? ["--model", choice.model, "--effort", choice.effort] : []);

export function createClaude(command: readonly string[]): TeamAgent {
  const program = command[0] ?? "";
  return {
    name: "claude",
    returnsMessageAfterStop: "yes",
    instructionFiles: [{ name: "CLAUDE.md", text: "@AGENTS.md\n" }],
    startCommand: (prompt) => [...command, prompt],
    beginCommand: (conversation, choice) => [...command, "--session-id", conversation, ...optionsFor(choice)],
    resumeCommand: (conversation, choice) => [...command, "--resume", conversation, ...optionsFor(choice)],
    asTyped: (text) => (text.startsWith(startsShellCommand) ? ` ${text}` : text),
    isProgramOf: (terminal) => isStartedAs(terminal, program),
    recognizes: (terminal) => isRunning(terminal, program),
    titleOf: ({ title }) => title.replace(statusMark, "").trim() || null,
  };
}
