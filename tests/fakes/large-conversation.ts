import { mkdirSync } from "node:fs";
import { createClaudeConversations } from "../../server/adapters/claude/conversations.ts";

const [action = "", home = ""] = process.argv.slice(2);
const folder = `${home}/work`;
const place = `${home}/.claude/projects/${folder.replace(/[^a-zA-Z0-9]/g, "-")}`;
const mebibyte = 1024 * 1024;
const line = (index: number, content: unknown, type = "user") => `${JSON.stringify({ type, uuid: `u${index}`, timestamp: "2026-01-01T00:00:00.000Z", message: { role: "user", content } })}\n`;
const result = (length: number) => [{ type: "tool_result", content: "x".repeat(length) }];

async function make(): Promise<void> {
  const { open } = await import("node:fs/promises");
  mkdirSync(folder);
  mkdirSync(place, { recursive: true });
  const file = await open(`${place}/large.jsonl`, "w");
  const common = line(1, result(10_000)).repeat(100);
  const longest = [line(2, result(5 * mebibyte)), line(2, "x".repeat(5 * mebibyte), "api-request-blob")].join("");
  let size = (await file.write(line(0, `<guild id="first" from="user">`))).bytesWritten;
  while (size < 400 * mebibyte) {
    size += (await file.write(longest)).bytesWritten;
    for (let count = 0; count < 40; count += 1) size += (await file.write(common)).bytesWritten;
  }
  await file.write(line(3, `<guild id="last" from="user">`));
  await file.close();
}

async function read(): Promise<number> {
  const { conversation, position } = (await createClaudeConversations(home).find(folder, "first", 0)) ?? { conversation: "", position: "" };
  let count = 0;
  let next = { position, hasMore: true };
  while (next.hasMore) {
    const reading = await createClaudeConversations(home).read(folder, conversation, next.position);
    count += reading.entries.length;
    next = reading;
  }
  return count;
}

const find = async (times: number) => (await Promise.all(Array.from({ length: times }, () => createClaudeConversations(home).find(folder, "first", 0)))).filter((found) => found?.position.startsWith("0:")).length;
const readFive = async () => (await Promise.all(Array.from({ length: 5 }, read))).filter((count) => count === 2).length;
const actions: Readonly<Record<string, () => Promise<unknown>>> = { make, read, find: () => find(1), findFive: () => find(5), readFive };
const started = Date.now();
const answer = await actions[action]?.();
console.log(JSON.stringify({ answer, milliseconds: Date.now() - started, peakMebibytes: Math.round(process.resourceUsage().maxRSS / 1024) }));
