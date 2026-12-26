import type { Agent, StartQuestion, TeamAgent } from "../../core/ports/agent.ts";
import { isRunning, isStartedAs } from "../../core/ports/program.ts";

const titlePrefix = "⛬ ";

const spaces = /\s+/gu;
const boxTop = /^╭─+╮$/u;
const boxBottom = /^╰─+╯$/u;
const boxRow = /^│(.*)│$/u;
// It can have the time of the last turn before it, and other words at the right of the same line.
const footer = /^(?:\[⏱ [^\]]+\] )?\? for help(?:\s{2,}.*)?$/u;

// What Droid 1.41.0 shows in an empty box before the first message. Another text there can be a draft of the user.
const hints = [
  "Write unit tests for this file",
  "Set up GitHub Actions for CI/CD",
  "Search the documentation for this library",
  "Review the changes in my current branch",
  "Optimize the performance of this component",
  "Implement a REST endpoint for user data",
  "How do I handle errors in async functions?",
  "Fix all lint warnings",
  "Explain how the codebase is organized",
  "Debug why users can't login",
  "Create a PR with these changes",
  "Add proper error handling to API calls",
].map((hint) => `>Try"${hint}"`.replaceAll(spaces, ""));

// The screen ends with the message box of Droid 1.41.0 with nothing in it. Any other screen can lose the message, or choose something with its Enter.
export function hasEmptyBox(screen: string): boolean {
  const lines = screen.split("\n").map((line) => line.trim()).filter(Boolean);
  const [top, bottom] = [lines.findLastIndex((line) => boxTop.test(line)), lines.findLastIndex((line) => boxBottom.test(line))];
  const rows = lines.slice(top + 1, bottom).map((line) => boxRow.exec(line)?.[1]?.trim());
  if (top === -1 || !rows.length || rows.includes(undefined) || !lines.slice(bottom + 1).every((line) => footer.test(line))) return false;
  // A narrow terminal breaks the hint in more than one row.
  return (rows.length === 1 && rows[0] === ">") || hints.includes(rows.join("").replaceAll(spaces, ""));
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

export function createDroidBot(command: readonly string[]): TeamAgent {
  const takesText = !hasOwnText(command);
  // hc reads a command of one word as a line of the shell, so the app refuses to open it. An empty text adds nothing.
  const withText = (text: string | null): readonly string[] => (takesText ? [...command, `${textOption}=${text ?? ""}`] : command);
  return {
    ...createDroid(command),
    instructionFiles: [],
    takesText,
    // Droid 1.41.0 reads a file without asking, also outside its folder and with every action on approval, so it gets no rule.
    readsImages: true,
    imageLimits: { types: ["image/png", "image/jpeg", "image/gif"], mostBytes: 5 * 1024 * 1024 },
    looksBeforeEachMessage: true,
    // Droid makes the id. The app learns it from the mark of the first message.
    beginCommand: (_conversation, _choice, text = null) => withText(text),
    resumeCommand: (conversation, _choice, text = null) => [...withText(text), "--resume", conversation],
    hasOpenMenu: (screen) => !hasEmptyBox(screen),
    startQuestion,
  };
}
