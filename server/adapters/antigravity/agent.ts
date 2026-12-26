import type { TeamAgent } from "../../core/ports/agent.ts";
import type { ChosenModel } from "../../core/ports/models.ts";
import { isRunning, isStartedAs } from "../../core/ports/program.ts";

const separator = /^─{10,}$/u;
const footers = ["? for shortcuts", "esc to cancel", "Press up to edit queued messages"];
const runningCommand = /^● \[\d\d:\d\d:\d\d\] .+ running$/u;

// A wide terminal also shows the model at the right of the same line.
const isFooter = (line: string): boolean => footers.some((footer) => line === footer || line.startsWith(`${footer}  `));
const isBelowBox = (line: string): boolean => isFooter(line) || separator.test(line) || runningCommand.test(line);

// The box of Antigravity CLI 1.6.4 with nothing in it, and below it only what is known. Any other screen can lose the message, or choose something with its Enter.
export function hasEmptyBox(screen: string): boolean {
  const lines = screen.split("\n").map((line) => line.trim()).filter(Boolean);
  const box = lines.lastIndexOf(">");
  const [above = "", below = "", ...rest] = [lines[box - 1], ...lines.slice(box + 1)];
  return box > 0 && separator.test(above) && separator.test(below) && rest.every(isBelowBox);
}

// hc reads a command of one word as a line of the shell, so the app refuses to open it. This is what Antigravity does without the option, which counts only with "--print".
const sameAsNothing = "--print-timeout=0s";

// The last option wins, so the choice of the user wins over the command of the configuration.
const optionsFor = (choice?: ChosenModel | null): readonly string[] => (choice ? ["--model", choice.model, "--effort", choice.effort] : []);

export function createAntigravity(command: readonly string[]): TeamAgent {
  const program = command[0] ?? "";
  return {
    name: "antigravity",
    returnsMessageAfterStop: "no",
    instructionFiles: [],
    takesText: false,
    readsImages: false,
    looksBeforeEachMessage: true,
    startCommand: (prompt) => [...command, "--prompt-interactive", prompt],
    // Antigravity refuses an id that it didn't make. The app learns the one it made from the mark of the first message.
    beginCommand: (_conversation, choice) => (command.length > 1 || choice ? [...command, ...optionsFor(choice)] : [...command, sameAsNothing]),
    resumeCommand: (conversation, choice) => [...command, "--conversation", conversation, ...optionsFor(choice)],
    hasOpenMenu: (screen) => !hasEmptyBox(screen),
    isProgramOf: (terminal) => isStartedAs(terminal, program),
    recognizes: (terminal) => isRunning(terminal, program),
    titleOf: ({ title }) => title.trim() || null,
  };
}
