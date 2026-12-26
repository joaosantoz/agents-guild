import { compareQuestion, questionIn, questionTool } from "./question.ts";
import type { Asked, AskedQuestion, HookAnswers, PermissionReader } from "../../core/ports/permissions.ts";

const longestWaitSeconds = 60 * 60;
const longestToolName = 100;
const knownFields = ["command", "description", "timeout", "run_in_background", "dangerouslyDisableSandbox"];
const commandQuestion = "approve Bash: ";
const questionWithoutText = "permission prompt";

type Fields = Readonly<Record<string, unknown>>;

const fieldsOf = (value: unknown): Fields | null => (typeof value === "object" && value !== null && !Array.isArray(value) ? { ...value } : null);

const isMissingOr = (type: "string" | "boolean" | "number", value: unknown): boolean => value === undefined || typeof value === type;

const inOneLine = (text: string): string => text.replaceAll(/\s+/g, " ").trim();

function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export const hasOwnSettings = (command: readonly string[]): boolean => command.some((word) => word === "--settings" || word.startsWith("--settings="));

// "hook" is a line for the shell. Claude Code reads only the last --settings, so the hook of all the permissions is also the one of the questions.
export const settingsWithHook = (hook: string, answers: HookAnswers = "all"): string => JSON.stringify({ hooks: { PermissionRequest: [{ ...(answers === "questions" && { matcher: questionTool }), hooks: [{ type: "command", command: hook, timeout: longestWaitSeconds }] }] } });

function commandOf({ command, description, timeout, run_in_background: background, dangerouslyDisableSandbox: outside }: Fields, folder: string): Asked | null {
  const isKnown = isMissingOr("string", description) && isMissingOr("number", timeout) && isMissingOr("boolean", background) && isMissingOr("boolean", outside);
  if (typeof command !== "string" || !command.trim() || !isKnown) return null;
  return {
    kind: "command",
    command,
    folder,
    description: typeof description === "string" && description.trim() ? description : null,
    isInBackground: background === true,
    isOutsideSandbox: outside === true,
    timeLimitMilliseconds: typeof timeout === "number" ? timeout : null,
  };
}

function read(text: string): Asked | AskedQuestion {
  const { hook_event_name: event, tool_name: name, tool_input: input, cwd, agent_id: agent, agent_type: agentType } = fieldsOf(jsonOf(text)) ?? {};
  const tool = typeof name === "string" && name ? name.slice(0, longestToolName) : null;
  const other = (reason: Extract<Asked, { kind: "other" }>["reason"]): Asked => ({ kind: "other", reason, tool });
  const fields = fieldsOf(input);
  if (name === questionTool) return { kind: "question", parts: event === "PermissionRequest" && agent === undefined && agentType === undefined ? questionIn(fields) : null };
  if (event !== "PermissionRequest" || tool === null || !fields) return other("unreadable");
  if (agent !== undefined || agentType !== undefined) return other("subagent");
  if (name !== "Bash") return other("notACommand");
  if (Object.keys(fields).some((field) => !knownFields.includes(field))) return other("unknownField");
  return (typeof cwd === "string" && cwd ? commandOf(fields, cwd) : null) ?? other("unreadable");
}

function compare(question: string | null, command: string): ReturnType<PermissionReader["compare"]> {
  if (question === null || question === questionWithoutText) return "notSaid";
  const asked = question.startsWith(commandQuestion) ? inOneLine(question.slice(commandQuestion.length)) : "";
  return asked && inOneLine(command).startsWith(asked) ? "same" : "different";
}

export function createClaudePermissions(command: readonly string[], hook: string): PermissionReader {
  const placeWith = (settings: readonly string[]) => (opened: readonly string[] | null) => {
    if (hasOwnSettings(command)) return "ownSettings";
    return opened === null || settings.some((one) => opened.includes(one)) ? "here" : "afterReopening";
  };
  const all = settingsWithHook(hook);
  return { read, compare, compareQuestion, placeOf: placeWith([all]), questionPlaceOf: placeWith([all, settingsWithHook(hook, "questions")]) };
}
