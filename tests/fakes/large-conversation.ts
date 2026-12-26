import { mkdirSync } from "node:fs";
import { createDevinConversations } from "../../server/adapters/harnesses/devin/conversations.ts";
import { createClaudeConversations } from "../../server/adapters/claude/conversations.ts";
import type { Page } from "../../server/core/ports/conversations.ts";
import { openDevin } from "./devin-database.ts";

const [action = "", home = "", agent = ""] = process.argv.slice(2);
const create = agent === "devin" ? createDevinConversations : createClaudeConversations;
const folder = `${home}/work`;
const place = `${home}/.claude/projects/${folder.replace(/[^a-zA-Z0-9]/g, "-")}`;
const mebibyte = 1024 * 1024;
const line = (index: number, content: unknown, type = "user") => `${JSON.stringify({ type, uuid: `u${index}`, timestamp: "2026-01-01T00:00:00.000Z", message: { role: "user", content } })}\n`;
const typed = (mark: string) => ({ role: "user", content: `<guild id="${mark}" from="user">`, metadata: { is_user_input: true } });
const result = (length: number) => [{ type: "tool_result", content: "x".repeat(length) }];

async function make(): Promise<void> {
  const { open } = await import("node:fs/promises");
  mkdirSync(folder);
  mkdirSync(place, { recursive: true });
  const file = await open(`${place}/large.jsonl`, "w");
  const common = line(1, result(10_000)).repeat(100);
  const longest = [line(2, result(5 * mebibyte)), line(2, "x".repeat(5 * mebibyte), "api-request-blob")].join("");
  let size = (await file.write(line(0, `<guild id="first" from="user">`))).bytesWritten;
  while (size < 250 * mebibyte) {
    size += (await file.write(longest)).bytesWritten;
    for (let count = 0; count < 40; count += 1) size += (await file.write(common)).bytesWritten;
  }
  await file.write(line(3, `<guild id="last" from="user">`));
  await file.close();
}

function makeDevin(): void {
  const { database, session, node } = openDevin(home, { isIndexed: false });
  mkdirSync(folder);
  session({ id: "large", folder, changedAt: 1 });
  database.exec("pragma journal_mode = off; begin");
  const count = 20_000;
  node("large", { id: 1, parent: null, message: typed("first"), at: 1 });
  for (let id = 2; id < count; id += 1) node("large", { id, parent: id - 1, message: { role: "tool", content: "x".repeat(id % 1000 ? 8_000 : 5 * mebibyte) }, at: 1 });
  node("large", { id: count, parent: count - 1, message: typed("last"), at: 1 });
  database.exec("commit; pragma journal_mode = wal");
  database.close();
}

async function read(): Promise<number> {
  const { conversation, position } = (await create(home).find(folder, "first", 0)) ?? { conversation: "", position: "" };
  let count = 0;
  let next = { position, hasMore: true };
  while (next.hasMore) {
    const reading = await create(home).read(folder, conversation, next.position);
    count += reading.entries.length;
    next = reading;
  }
  return count;
}

const find = async (times: number) => (await Promise.all(Array.from({ length: times }, () => create(home).find(folder, "first", 0)))).filter((found) => ["start", "0:0"].includes(found?.position.replace(/^0:.*/, "0:0") ?? "")).length;
async function readBack(parts: number): Promise<number> {
  let count = 0;
  let next: string | null = null;
  for (let part = 0; part < parts; part += 1) {
    const page: Page = await create(home).readPage(folder, "large", next, "back");
    count += page.entries.length;
    if (page.older === null) return count;
    next = page.older;
  }
  return count;
}

const readFive = async () => (await Promise.all(Array.from({ length: 5 }, read))).filter((count) => count === 2).length;
const actions: Readonly<Record<string, () => Promise<unknown>>> = { make: agent === "devin" ? async () => makeDevin() : make, read, find: () => find(1), findFive: () => find(5), readFive, lastTwoParts: () => readBack(2), readBack: () => readBack(Infinity) };
const started = Date.now();
const answer = await actions[action]?.();
console.log(JSON.stringify({ answer, milliseconds: Date.now() - started, peakMebibytes: Math.round(process.resourceUsage().maxRSS / 1024) }));
