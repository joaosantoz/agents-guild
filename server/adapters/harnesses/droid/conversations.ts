import { join } from "node:path";
import type { Conversations, Entry } from "../../../core/ports/conversations.ts";
import { createConversations } from "../../lines/conversations.ts";
import { opened, ran, searched, searchedWeb, type Tool, withFile, wordsOf } from "../../lines/did.ts";
import { blockSteps, callIdOf } from "../../lines/step.ts";
import { type Block, blocksOf, type Fields, fieldsOf, textIn, textOf } from "../../lines/fields.ts";

const complete = ["completed", "spec_handoff"];
// "permission_rejected" is a Stop while Droid asked for a permission.
const interrupted = ["cancelled", "permission_rejected", "process_exit"];

function endingOf(line: Fields, atMilliseconds: number): Entry {
  const reason = textOf(line.reason);
  const id = `${textOf(line.turnId) ?? ""}/end`;
  if (reason !== null && complete.includes(reason)) return { kind: "ended", id, atMilliseconds, how: "complete", reason: null, isTemporary: false };
  if (reason !== null && interrupted.includes(reason)) return { kind: "ended", id, atMilliseconds, how: "interrupted", reason, isTemporary: false };
  return { kind: "ended", id, atMilliseconds, how: "failed", reason, isTemporary: "unknown" };
}

const tools: ReadonlyMap<string, Tool> = new Map([
  ["Execute", { doing: "command", didOf: (input) => ran(input.command) }],
  ["Read", { doing: "reading", didOf: (input) => withFile("read", input.file_path) }],
  ["Edit", { doing: "editing", didOf: (input) => withFile("edited", input.file_path) }],
  ["Create", { doing: "editing", didOf: (input) => withFile("wrote", input.file_path) }],
  ["Grep", { doing: "searching", didOf: ({ pattern, path }) => searched(pattern, path) }],
  ["LS", { doing: "searching", didOf: (input) => withFile("listed", input.directory_path) }],
  ["FetchUrl", { doing: "web", didOf: (input) => opened(input.url) }],
  ["WebSearch", { doing: "web", didOf: (input) => searchedWeb(input.query) }],
]);

// Droid writes its own words in "summary", and those of a subagent in "description".
function stepOf({ name, input, id: toolUse }: Fields) {
  const [tool, given] = [textOf(name) ?? "", fieldsOf(input)];
  const description = wordsOf(given.summary) ?? wordsOf(given.description);
  const known = tools.get(tool);
  const did = description === null ? known?.didOf(given) : null;
  const call = callIdOf(toolUse);
  return { title: description ?? tool, doing: known?.doing ?? "tool", ...(did && { did }), ...(call !== null && { call }) } as const;
}

function partOf({ type, text, fields }: Block, id: string, atMilliseconds: number): readonly Entry[] {
  if (type === "text" && text) return [{ kind: "reply", id, atMilliseconds, text }];
  if (type === "tool_use") return [{ kind: "step", id, atMilliseconds, ...stepOf(fields) }];
  return [];
}

// Droid gives this only to the model, which can answer without telling the user.
const imageProblem = /^Error: (?:Unsupported image type: |Image file exceeds |Error reading file: Unable to compress image )/;

function imageProblemsOf(blocks: readonly Block[], id: string, atMilliseconds: number): readonly Entry[] {
  return blocks.flatMap(({ type, fields }, index) => {
    const problem = type === "tool_result" && fields.is_error === true ? textOf(fields.content) : null;
    return problem !== null && imageProblem.test(problem) ? [{ kind: "step", id: `${id}/${index}`, atMilliseconds, title: `An image wasn't opened. ${problem.slice("Error: ".length)}` }] : [];
  });
}

function entriesOf(line: Fields, atMilliseconds: number): readonly Entry[] {
  if (line.type === "agent_turn_outcome") return [endingOf(line, atMilliseconds)];
  const { role, content, visibility, systemNotice } = fieldsOf(line.message);
  if (line.type !== "message" || visibility === "llm_only" || systemNotice === true) return [];
  const id = textOf(line.id) ?? "";
  const blocks = blocksOf(content);
  if (role === "assistant") return blocks.flatMap((block, index) => partOf(block, `${id}/${index}`, atMilliseconds));
  if (role !== "user") return [];
  if (blocks.some(({ type }) => type === "tool_result")) return imageProblemsOf(blocks, id, atMilliseconds);
  const text = textIn(blocks.filter((block) => !block.text.startsWith("<system-reminder>")));
  return text ? [{ kind: "received", id, atMilliseconds, text }] : [];
}

export function createDroidConversations(home: string): Conversations {
  return createConversations({
    root: join(home, ".factory", "sessions"),
    folderName: (folder) => folder.replaceAll("/", "-"),
    uselessWhenLong: [{ content: `"type":"tool_result"` }],
    isSubagent: ({ callingSessionId }) => Boolean(callingSessionId),
    entriesOf,
    steps: blockSteps(tools),
  });
}
