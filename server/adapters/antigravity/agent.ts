import type { TeamAgent } from "../../core/ports/agent.ts";
import { isRunning, isStartedAs } from "../../core/ports/program.ts";

const separator = /^─{10,}$/u;
const footers = ["? for shortcuts", "esc to cancel", "Press up to edit queued messages"];
const runningCommand = /^● \[\d\d:\d\d:\d\d\] .+ running$/u;

const isBelowBox = (line: string): boolean => footers.includes(line) || separator.test(line) || runningCommand.test(line);

// The box of Antigravity CLI 1.6.4 with nothing in it, and below it only what is known. Any other screen can lose the message, or choose something with its Enter.
export function hasEmptyBox(screen: string): boolean {
  const lines = screen.split("\n").map((line) => line.trim()).filter(Boolean);
  const box = lines.lastIndexOf(">");
  const [above = "", below = "", ...rest] = [lines[box - 1], ...lines.slice(box + 1)];
  return box > 0 && separator.test(above) && separator.test(below) && rest.every(isBelowBox);
}

export function createAntigravity(command: readonly string[]): TeamAgent {
  const program = command[0] ?? "";
  return {
    name: "antigravity",
    returnsMessageAfterStop: "no",
    instructionFiles: [],
    takesText: false,
    looksBeforeEachMessage: true,
    startCommand: (prompt) => [...command, "--prompt-interactive", prompt],
    // Antigravity refuses an id that it didn't make. The app learns the one it made from the mark of the first message.
    beginCommand: () => command,
    resumeCommand: (conversation) => [...command, "--conversation", conversation],
    hasOpenMenu: (screen) => !hasEmptyBox(screen),
    isProgramOf: (terminal) => isStartedAs(terminal, program),
    recognizes: (terminal) => isRunning(terminal, program),
    titleOf: ({ title }) => title.trim() || null,
  };
}
