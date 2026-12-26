import type { Agent, StartQuestion, TeamAgent } from "../../../core/ports/agent.ts";
import type { ChosenModel } from "../../../core/ports/models.ts";
import { isRunning, isStartedAs } from "../../../core/ports/program.ts";

const titlePrefix = "⛬ ";

const boxTop = /^╭─+╮$/u;
const boxBottom = /^╰─+╯$/u;
const boxRow = /^│(.*)│$/u;
// It can have the time of the last turn before it, and other words at the right of the same line.
const footer = /^(?:\[⏱ [^\]]+\] )?\? for help(?:\s{2,}.*)?$/u;

// All that Droid 1.41.0 shows in English in an empty box before the first message, read from its program.
const hints = [
  '> Try "Write unit tests for this file"',
  '> Try "Set up GitHub Actions for CI/CD"',
  '> Try "Search the documentation for this library"',
  '> Try "Review the changes in my current branch"',
  '> Try "Optimize the performance of this component"',
  '> Try "Implement a REST endpoint for user data"',
  '> Try "How do I handle errors in async functions?"',
  '> Try "Fix all lint warnings"',
  '> Try "Explain how the codebase is organized"',
  `> Try "Debug why users can't login"`,
  '> Try "Create a PR with these changes"',
  '> Try "Add proper error handling to API calls"',
  '> Type "Review this code for security issues"',
];

// A narrow terminal breaks the hint in more than one row. A text that only looks like a hint can be of the user.
const isHint = (rows: readonly string[]): boolean => hints.some((hint) => rows.reduce<string | null>((rest, row) => (row && rest?.startsWith(row) ? rest.slice(row.length).trimStart() : null), hint) === "");

// The screen ends with the message box of Droid 1.41.0 with nothing in it. Any other screen can lose the message, or choose something with its Enter.
export function hasEmptyBox(screen: string): boolean {
  const lines = screen.split("\n").map((line) => line.trim()).filter(Boolean);
  const [top, bottom] = [lines.findLastIndex((line) => boxTop.test(line)), lines.findLastIndex((line) => boxBottom.test(line))];
  const rows = lines.slice(top + 1, bottom).map((line) => boxRow.exec(line)?.[1]?.trim());
  if (top === -1 || !rows.length || rows.includes(undefined) || !lines.slice(bottom + 1).every((line) => footer.test(line))) return false;
  return (rows.length === 1 && rows[0] === ">") || isHint(rows.map((row) => row ?? ""));
}

function startQuestion(screen: string): StartQuestion | null {
  if (screen.includes("Trust this folder?") && screen.includes("Exit without trusting")) return "folderTrust";
  return screen.includes("Please login with your Factory account") ? "login" : null;
}

const textOption = "--append-system-prompt";
const ownText = [textOption, `${textOption}-file`];
const hasOwnText = (command: readonly string[]): boolean => command.some((word) => ownText.some((option) => word === option || word.startsWith(`${option}=`)));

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

// "modelOptions" gives a new conversation its model. An open one keeps the model that it has.
export function createDroidBot(command: readonly string[], modelOptions: (choice: ChosenModel) => readonly string[] = () => []): TeamAgent {
  const takesText = !hasOwnText(command);
  // hc reads a command of one word as a line of the shell, so the app refuses to open it. An empty text adds nothing.
  const withText = (text: string | null): readonly string[] => (takesText ? [...command, `${textOption}=${text ?? ""}`] : command);
  return {
    ...createDroid(command),
    instructionFiles: [],
    takesText,
    // Droid 1.41.0 reads a file without asking, also outside its folder and with every action on approval, so it gets no rule.
    readsImages: true,
    // The sizes of the files are the largest that were tried, not limits that it gave.
    // Droid 1.41.0 hides the images from a custom model of the type "generic-chat-completion-api", unless its entry of "customModels" has "noImageSupport": false.
    imageLimits: { types: ["image/png", "image/jpeg", "image/gif"], mostBytes: 5 * 1024 * 1024, mostBytesOfFile: { "text/plain": 1024 * 1024, "application/pdf": 9 * 1024 * 1024 } },
    readsFiles: true,
    looksBeforeEachMessage: true,
    // Droid makes the id. The app learns it from the mark of the first message.
    beginCommand: (_conversation, choice, text = null) => [...withText(text), ...(choice ? modelOptions(choice) : [])],
    resumeCommand: (conversation, _choice, text = null) => [...withText(text), "--resume", conversation],
    hasOpenMenu: (screen) => !hasEmptyBox(screen),
    startQuestion,
  };
}
