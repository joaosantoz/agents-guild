// In a text of the result, these quotes have a backslash before them. The search begins with "_" because it is rare in a line.
const mark = Buffer.from(`_error":true`);
const before = /"tool_use_id":"([\w.:-]{1,200})","is$/;
const after = /^,"tool_use_id":"([\w.:-]{1,200})"[,}]/;
const longestBeside = 260;

function callAt(line: Buffer, at: number): string | undefined {
  const end = at + mark.length;
  const [start, rest] = [line.toString("latin1", Math.max(at - longestBeside, 0), at), line.toString("latin1", end, end + longestBeside)];
  return start.endsWith(`"is`) ? (after.exec(rest)?.[1] ?? before.exec(start)?.[1]) : undefined;
}

// Both agents write the id of the call beside the mark of an error, so a result of many MB isn't parsed to know that it failed.
export function failuresOf(line: Buffer): string | null {
  const calls: string[] = [];
  for (let at = line.indexOf(mark); at !== -1; at = line.indexOf(mark, at + mark.length)) {
    const call = callAt(line, at);
    if (call !== undefined) calls.push(call);
  }
  return calls.length ? JSON.stringify({ type: "user", message: { content: calls.map((call) => ({ type: "tool_result", is_error: true, tool_use_id: call })) } }) : null;
}
