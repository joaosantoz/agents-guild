import type { TeamAgent } from "../../core/ports/agent.ts";
import type { ChosenModel } from "../../core/ports/models.ts";
import { isRunning, isStartedAs } from "../../core/ports/program.ts";
import type { HookAnswers } from "../../core/ports/permissions.ts";
import { hasOwnSettings, settingsWithHook } from "./permission.ts";

const statusMark = /^[✳⠀-⣿]\s+/u;

// The question that Claude Code opens at a limit, as it is before any key: the first answer is the marked one.
const limitQuestion = /^What do you want to do\?\n❯ 1\. Stop and wait for limit to reset\n(?:\d\. .+\n)*enter to confirm · esc to cancel$/iu;
const separator = /^[─▔━]+$/u;

// The last words of the menus of Claude Code 2.1.358, without spaces, because a narrow terminal breaks the line anywhere.
const endOfMenu = "entertoconfirm·esctocancel";
const spacesAndLines = /[\s\u2500-\u259f]+/gu;

const hasOpenMenu = (screen: string): boolean => screen.replaceAll(spacesAndLines, "").toLowerCase().endsWith(endOfMenu);

const rule = /^─+$/u;

// The box of Claude Code 2.1.358 is what is between the last two lines that cross the screen. Only its state is below it, two columns in.
function hasEmptyBox(screen: string): boolean {
  const lines = screen.split("\n").map((line) => line.trimEnd());
  const bottom = lines.findLastIndex((line) => rule.test(line));
  const isBox = bottom > 1 && lines[bottom - 1] === "❯" && lines[bottom - 2] === lines[bottom];
  return isBox && lines.slice(bottom + 1).every((line) => line === "" || line.startsWith("  "));
}

function isLimitQuestion(screen: string): boolean {
  const lines = screen.split("\n").map((line) => line.trim()).filter((line) => line && !separator.test(line));
  const start = lines.findLastIndex((line) => line === "What do you want to do?");
  return start !== -1 && limitQuestion.test(lines.slice(start).join("\n"));
}

const startsShellCommand = "!";

// Claude Code 2.1.358 takes a line that is only the path of an image out of the text and attaches the image. A large one holds the message in the box.
// A space before a "/" begins another path in the same line. A line that begins with a command, as in "/review /a/one.png", isn't one of these.
const imageLine = /^([^\S\r\n\u2028\u2029]*)(["']?\/(?![\w:-]+\s).*\.(?:png|jpe?g|gif|webp)["']?(?: +["']?\/.*)?)([^\S\r\n\u2028\u2029]*)$/gimu;

// The last option wins, so the choice of the user wins over the command of the configuration.
const optionsFor = (choice?: ChosenModel | null): readonly string[] => (choice ? ["--model", choice.model, "--effort", choice.effort] : []);

// The last text wins, one in a file is added to it, and the snapshot decides which one a conversation keeps. So the choice of the user stays alone.
const ownText = ["--append-system-prompt", "--append-system-prompt-file", "--system-prompt-snapshot"];
const hasOwnText = (command: readonly string[]): boolean => command.some((word) => ownText.some((option) => word === option || word.startsWith(`${option}=`)));

// Only reading, and only this folder. It adds to another --allowedTools of the command. --add-dir opens a question of trust, and lets the agent write there.
const readingOf = (folder?: string | null): readonly string[] => (folder ? ["--allowedTools", `Read(/${folder}/**)`] : []);

// "hook" is the line that asks the app for each permission, or only for each question. Claude Code reads only its last --settings, so the one of the user stays alone.
export function createClaude(command: readonly string[], hook: string | null = null, answers: HookAnswers = "all"): TeamAgent {
  const settings = hook === null || hasOwnSettings(command) ? [] : ["--settings", settingsWithHook(hook, answers)];
  const takesText = !hasOwnText(command);
  const withText = (text?: string | null): readonly string[] => (text && takesText ? ["--append-system-prompt", text] : []);
  const program = command[0] ?? "";
  return {
    name: "claude",
    returnsMessageAfterStop: "yes",
    stopsTurnSafely: true,
    instructionFiles: [{ name: "CLAUDE.md", text: "@AGENTS.md\n" }],
    startCommand: (prompt) => [...command, prompt],
    takesText,
    readsImages: true,
    readsFiles: true,
    beginCommand: (conversation, choice, text, images) => [...command, ...settings, ...withText(text), "--session-id", conversation, ...readingOf(images), ...optionsFor(choice)],
    resumeCommand: (conversation, choice, text, images) => [...command, ...settings, ...withText(text), "--resume", conversation, ...readingOf(images), ...optionsFor(choice)],
    isLimitQuestion,
    hasOpenMenu,
    hasEmptyBox,
    asTyped: (text) => `${text.startsWith(startsShellCommand) ? " " : ""}${text.replaceAll(imageLine, "$1`$2`$3")}`,
    isProgramOf: (terminal) => isStartedAs(terminal, program),
    recognizes: (terminal) => isRunning(terminal, program),
    titleOf: ({ title }) => title.replace(statusMark, "").trim() || null,
  };
}
