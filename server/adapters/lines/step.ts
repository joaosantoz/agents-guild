import type { Doing } from "../../core/ports/background.ts";
import type { Did, Entry } from "../../core/ports/conversations.ts";
import { longestShown, type OpenedStep, type ShownText, type StepResult, type StepSought } from "../../core/ports/steps.ts";
import type { Search, Tool } from "./did.ts";
import { blocksOf, type Fields, fieldsOf, parsed, textOf } from "./fields.ts";
import { filesInResult, filesOfGlob } from "./searched-files.ts";
import { linesBefore, linesFrom, type LongLine, pointOfTime, type Seen } from "./file.ts";

export type Call = Pick<OpenedStep, "tool" | "doing" | "input" | "files" | "file"> & { readonly call: string | null; readonly search: Search | null };
export type CallResult = { readonly isFailed: boolean; readonly result: StepResult };
export type StepFormat = {
  // The calls whose result has the mark of an error.
  readonly failedIn?: (line: Fields) => readonly string[];
  // `index` is the last part of the id of the step.
  readonly callIn: (line: Fields, index: number) => Call | null;
  // Left out, the app doesn't know where this agent writes the result.
  readonly resultIn?: (line: Fields, call: string) => CallResult | null;
};
type Reader = StepFormat & { readonly entriesOf: (line: Fields, atMilliseconds: number) => readonly Entry[]; readonly timeOf: (line: Fields) => number | null };

const longestScan = 8 * 1024 * 1024;
const shortestId = 16;

const shown = (text: string): ShownText => ({ text: text.slice(0, longestShown).toWellFormed(), characters: text.length });

// Each value is cut before it is joined, so a large one isn't copied.
function fieldsShown(input: Fields): ShownText {
  const parts = Object.entries(input).map(([name, value]) => ({ name, text: textOf(value) ?? JSON.stringify(value) ?? "" }));
  const characters = parts.reduce((total, { name, text }) => total + name.length + text.length + 2, Math.max(parts.length - 1, 0));
  return { text: parts.map(({ name, text }) => `${name}: ${text.slice(0, longestShown)}`).join("\n").slice(0, longestShown).toWellFormed(), characters };
}

const isOfFile = (did: Did): did is Extract<Did, { readonly path: string }> => did.kind === "read" || did.kind === "edited" || did.kind === "wrote";

// No system opens a longer path.
const longestPath = 4096;

function pathIn(input: Fields, { pathOf }: Tool): string | null {
  return textOf(pathOf?.(input))?.trim() || null;
}

const joined = (...parts: readonly OpenedStep["files"][]): OpenedStep["files"] => (parts.includes("notKnown") ? "notKnown" : (parts as readonly (readonly string[])[]).flat());

// The files that the fields name. Those of the result of a search come after it is read.
function filesOf(input: Fields, known: Tool | undefined): OpenedStep["files"] {
  if (!known) return [];
  const path = pathIn(input, known);
  if (path !== null && path.length > longestPath) return "notKnown";
  if (path === null && (known.doing === "reading" || known.doing === "editing")) return "notKnown";
  return [...(path === null ? [] : [path]), ...filesOfGlob(known.searchOf?.(input).glob)];
}

export function callOf(call: string | null, name: unknown, input: Fields, known: Tool | undefined): Call {
  const did = known?.didOf(input) ?? null;
  const doing: Doing = known?.doing ?? "tool";
  const command = did?.kind === "ran" ? (textOf(input.command) ?? textOf(input.CommandLine)) : null;
  return { call, tool: textOf(name) ?? "", doing, input: command === null ? fieldsShown(input) : shown(command), files: filesOf(input, known), search: known?.searchOf?.(input) ?? null, ...(did && known && isOfFile(did) && { file: pathIn(input, known) ?? did.path }) };
}

const longestCallId = 200;

// An id is short, and another text never takes its place.
export const callIdOf = (value: unknown): string | null => {
  const id = textOf(value);
  return id !== null && id.length <= longestCallId && /^[\w.:-]+$/.test(id) ? id : null;
};

// Claude Code and Droid write the call and its result in the same way.
export const blockSteps = (tools: ReadonlyMap<string, Tool>): StepFormat => ({
  failedIn: (line) => blocksOf(fieldsOf(line.message).content).flatMap(({ type, fields }) => (type === "tool_result" && fields.is_error === true ? (callIdOf(fields.tool_use_id) ?? []) : [])),
  callIn: (line, index) => {
    const block = blocksOf(fieldsOf(line.message).content)[index];
    return block?.type === "tool_use" ? callOf(textOf(block.fields.id), block.fields.name, fieldsOf(block.fields.input), tools.get(textOf(block.fields.name) ?? "")) : null;
  },
  resultIn: (line, call) => {
    const block = blocksOf(fieldsOf(line.message).content).find(({ type, fields }) => type === "tool_result" && fields.tool_use_id === call);
    if (!block) return null;
    const parts = blocksOf(block.fields.content);
    const text = parts.filter(({ type }) => type === "text").map((part) => part.text).join("\n");
    const others = [...new Set(parts.flatMap(({ type }) => (type === "text" ? [] : [(type ?? "unknown").slice(0, 100)])))].slice(0, 10);
    return { isFailed: block.fields.is_error === true, result: { ...shown(text), others } };
  },
});

type Lines = AsyncGenerator<Seen, void>;
type Outcome = Pick<OpenedStep, "state" | "result">;

const names = ({ head, tail }: LongLine, id: string): boolean => id.length >= shortestId && (head.includes(id) || tail.includes(id));
const endsTurn = (entries: readonly Entry[]): boolean => entries.some((entry) => entry.kind === "ended" || entry.kind === "began" || (entry.kind === "received" && !entry.enteredTurn));

async function findCall(lines: Lines, { id, atMilliseconds }: StepSought, { callIn, entriesOf, timeOf }: Reader): Promise<Call | "notFound" | "tooLarge"> {
  const slash = id.lastIndexOf("/");
  const stepIn = (line: Fields) => ((timeOf(line) ?? atMilliseconds) === atMilliseconds ? entriesOf(line, atMilliseconds).find((entry) => entry.kind === "step" && entry.id === id) : undefined);
  for (let next = await lines.next(); !next.done; next = await lines.next()) {
    const seen = next.value;
    if (seen.kind === "long" && names(seen, id.slice(0, slash))) return "tooLarge";
    if (seen.kind !== "line") continue;
    const line = parsed(seen.text);
    const step = stepIn(line);
    const call = step && callIn(line, Number(id.slice(slash + 1)));
    if (step) return call && step.kind === "step" ? { ...call, doing: step.doing ?? call.doing } : "notFound";
  }
  return "notFound";
}

async function findResult(lines: Lines, call: string, resultIn: NonNullable<StepFormat["resultIn"]>, { entriesOf }: Reader): Promise<Outcome> {
  for (let next = await lines.next(); !next.done; next = await lines.next()) {
    const seen = next.value;
    if (seen.kind === "end") return { state: "running", result: null };
    if (seen.kind === "long") {
      // The mark of an error can be in the part that isn't read.
      if (names(seen, call)) return { state: "notKnown", result: "tooLarge" };
      continue;
    }
    const line = parsed(seen.text);
    const found = seen.text.includes(call) ? resultIn(line, call) : null;
    if (found) return { state: found.isFailed ? "failed" : "done", result: found.result };
    if (endsTurn(entriesOf(line, 0))) return { state: "noResult", result: null };
  }
  return { state: "notKnown", result: null };
}

// The words of a failed search are of its error, and not of a file.
function filesOfResult(search: Search | null, { state, result }: Outcome): OpenedStep["files"] {
  if (!search || state === "failed" || result === null || result === "tooLarge") return [];
  return filesInResult(result.text, result.characters > result.text.length, search);
}

async function readFrom(path: string, offset: number, limit: number, sought: StepSought, reader: Reader): Promise<OpenedStep | "notFound" | "tooLarge"> {
  const lines = linesFrom(path, offset, limit);
  try {
    const found = await findCall(lines, sought, reader);
    if (typeof found === "string") return found;
    const { call, search, ...step } = found;
    const outcome: Outcome = call !== null && reader.resultIn ? await findResult(lines, call, reader.resultIn, reader) : { state: "notKnown", result: null };
    return { ...step, ...outcome, files: joined(step.files, filesOfResult(search, outcome)) };
  } finally {
    await lines.return();
  }
}

export async function readStep(path: string, sought: StepSought, reader: Reader): Promise<OpenedStep | "notFound" | "tooLarge"> {
  const point = await pointOfTime(path, sought.atMilliseconds, (text) => reader.timeOf(parsed(text)));
  const found = await readFrom(path, point.offset, longestScan, sought, reader);
  if (found !== "notFound") return found;
  // The search of a time jumps over a long line, and the lines can be out of order, so the step can be right before.
  const before = await linesBefore(path, point, []);
  return before ? readFrom(path, before.start, point.offset - before.start + longestScan, sought, reader) : found;
}
