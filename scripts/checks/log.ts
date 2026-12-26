export type Failure = {
  readonly where: string;
  readonly name: string;
  readonly reason: string;
};

// What a test prints can move the cursor or change the direction of the text. gh writes some of these characters as ^[.
// oxlint-disable-next-line eslint/no-control-regex
const controls = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|(?:\u001b|\^\[)\[[0-?]*[ -/]*[@-~]|[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const ownFolder = /(?:file:\/\/)?\/(?:home|Users)\/runner\/work\/[^/\s]+\/[^/\s]+\//g;
const lastOfStep = /^##\[error\](?:Process completed with exit code|The job .*exceeded the maximum execution time|The operation was canceled)/;
const stack = /^\s+at .*?((?:[\w@.-]+\/)*[\w.-]+\.(?:ts|vue|js|mjs):\d+:\d+)\)?/;
const isFrame = (line: string) => /^\s+at /.test(line);

// Each line that gh gives begins with the job, the step and the time.
export function linesOf(log: string): readonly string[] {
  return log.split("\n").map((line) => line.replace(/^[^\t]*\t[^\t]*\t\uFEFF?\S+Z ?/, "").replace(controls, "").replace(ownFolder, "").trimEnd());
}

export function failedStep(lines: readonly string[]): readonly string[] {
  const end = lines.findIndex((line) => lastOfStep.test(line));
  const before = end === -1 ? lines : lines.slice(0, end + 1);
  const start = before.findLastIndex((line) => line.startsWith("##[group]Run "));
  return before.slice(start + 1);
}

const trimmed = (lines: readonly string[]) => {
  const first = lines.findIndex((line) => line.trim() !== "");
  const last = lines.findLastIndex((line) => line.trim() !== "");
  return first === -1 ? [] : lines.slice(first, last + 1);
};

function withoutMargin(lines: readonly string[]): string {
  const kept = trimmed(lines);
  const margin = Math.min(...kept.filter((line) => line.trim() !== "").map((line) => line.search(/\S/)));
  return kept.map((line) => line.slice(margin)).join("\n");
}

const frameIn = (lines: readonly string[]) => lines.map((line) => (line.includes("node:internal") || line.includes("node_modules/") ? null : stack.exec(line)?.[1])).find((path) => path) ?? null;

const blocksFrom = (lines: readonly string[], start: RegExp) => {
  const starts = lines.flatMap((line, index) => (start.test(line) ? [index] : []));
  return starts.map((from, index) => lines.slice(from, starts[index + 1]));
};

// A test file that didn't load says only "test failed" in the list, and its error is before it.
function errorOfFile(lines: readonly string[], file: string): string | null {
  const end = lines.findIndex((line) => line.startsWith(`✖ ${file} (`));
  const before = lines.slice(Math.max(0, end - 60), Math.max(0, end));
  const start = before.findLastIndex((line) => /^(?:\w*Error\b|\S+: \w*Error\b)/.test(line));
  if (start === -1) return null;
  const rest = before.slice(start);
  const frame = rest.findIndex(isFrame);
  return trimmed(rest.slice(0, frame === -1 ? 6 : frame)).join("\n");
}

function failuresOfNode(lines: readonly string[]): readonly Failure[] {
  const start = lines.findLastIndex((line) => line === "✖ failing tests:");
  if (start === -1) return [];
  const list = lines.slice(start).filter((line) => !line.startsWith("##[error]"));
  return blocksFrom(list, /^test at \S+:\d+:\d+$/).map(([first = "", title = "", ...rest]) => {
    const where = first.replace("test at ", "");
    const name = title.replace(/^✖ /, "").replace(/ \([\d.]+ms\)$/, "");
    const frame = rest.findIndex(isFrame);
    const reason = withoutMargin(frame === -1 ? rest : rest.slice(0, frame));
    if (reason === "'test failed'") return { where, name, reason: errorOfFile(lines.slice(0, start), name) ?? reason };
    const hasValues = /^\s*[+-] /m.test(reason) || reason.includes(" !== ");
    const values = hasValues || frame === -1 ? [] : rest.slice(frame).filter((line) => /^ {4}(?:expected|actual): /.test(line)).map((line) => line.trim());
    const at = frame === -1 ? null : frameIn(rest.slice(frame));
    return { where, name, reason: [reason, ...values, ...(at ? [`at ${at}`] : [])].join("\n") };
  });
}

const endOfReason = /^\s+(?:Call log:|(?:> *)?\d+ \||at |Error Context:|attachment #)/;

function failuresOfPage(lines: readonly string[]): readonly Failure[] {
  const summary = lines.findLastIndex((line) => /^ {2}\d+ failed$/.test(line));
  const before = summary === -1 ? lines : lines.slice(0, summary);
  return blocksFrom(before, /^ {2}\d+\) \S+\.spec\.ts:\d+:\d+ › /).map(([first = "", ...rest]) => {
    const [, where = "", title = ""] = /^ {2}\d+\) (\S+) › (.*)$/.exec(first) ?? [];
    const end = rest.findIndex((line) => endOfReason.test(line));
    const reason = withoutMargin(end === -1 ? rest : rest.slice(0, end));
    const at = frameIn(rest);
    const more = rest.filter((line) => /^ {4}(?:\w*Error: |Test timeout of )/.test(line)).length - 1;
    const code = rest.find((line) => /^\s+> *\d+ \|/.test(line))?.replace(/^\s+> *\d+ \| */, "");
    return {
      where: `page-tests/${where.replace(/^page-tests\//, "")}`,
      name: title.replace(/ ─+$/, "").trim(),
      reason: [reason, ...(at ? [`at ${at}${code ? `: ${code}` : ""}`] : []), ...(more > 0 ? [`and ${more} more in this test`] : [])].join("\n"),
    };
  });
}

function failuresOfTypes(lines: readonly string[]): readonly Failure[] {
  const start = /^(?:##\[error\])?(\S[^()]*)\((\d+),(\d+)\): error (TS\d+): (.*)$/;
  const folder = lines.some((line) => line.startsWith("> node ../node_modules/")) ? "page-tests/" : "";
  return blocksFrom(lines, start).map(([first = "", ...rest]) => {
    const [, file, line, column, name = "", message = ""] = start.exec(first) ?? [];
    const end = rest.findIndex((each) => !/^\s+\S/.test(each));
    return { where: `${folder}${file}:${line}:${column}`, name, reason: [message, ...rest.slice(0, end === -1 ? rest.length : end)].join("\n") };
  });
}

function failuresOfLint(lines: readonly string[]): readonly Failure[] {
  if (!lines.some((line) => /^> oxlint\b/.test(line))) return [];
  return lines.flatMap((line) => {
    const [, where, reason] = /^##\[error\](\S.*?:\d+:\d+): (.*)$/.exec(line) ?? [];
    return where && reason !== undefined ? [{ where, name: "lint", reason }] : [];
  });
}

export function failuresOf(step: readonly string[]): readonly Failure[] {
  return [failuresOfNode, failuresOfPage, failuresOfTypes, failuresOfLint].map((read) => read(step)).find((failures) => failures.length > 0) ?? [];
}

// The first lines of the error and the last ones of the step. A build that fails says the reason first, and a long list after it.
export function endOf(step: readonly string[]): string {
  const lines = step.filter((line) => line.trim() !== "" && !isFrame(line) && !lastOfStep.test(line));
  const start = lines.findIndex((line) => /^(?:✗|error\b|npm error|\w*Error\b)/.test(line));
  if (start === -1 || lines.length - start <= 12) return lines.slice(-12).join("\n");
  return [...lines.slice(start, start + 6), "...", ...lines.slice(-Math.min(6, lines.length - start - 6))].join("\n");
}
