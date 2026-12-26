import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { createClaudeConversations } from "../server/adapters/claude/conversations.ts";
import { createDevinConversations } from "../server/adapters/harnesses/devin/conversations.ts";
import { createDroidConversations } from "../server/adapters/harnesses/droid/conversations.ts";
import type { Conversations, Entry } from "../server/core/ports/conversations.ts";
import { openDevin } from "./fakes/devin-database.ts";

export type Line = Readonly<Record<string, unknown>>;
export type Kind = {
  readonly name: string;
  readonly create: (home: string) => Conversations;
  readonly write: (home: string, folder: string, name: string, lines: readonly Line[], changedAt: string) => void;
  readonly received: (text: string, time?: string | null) => Line;
  readonly reply: (text: string) => readonly Line[];
  readonly toolResult: (text: string) => Line;
};
export type FileKind = Kind & { readonly place: (folder: string) => string; readonly fixture: string };

export const since = Date.parse("2026-01-01T00:00:00.000Z");
export const time = (second: number) => new Date(since + second * 1000).toISOString();
export const header = (mark: string) => `<guild id="${mark}" from="user">\nhello\n</guild>`;
export const text = (value: string) => [{ type: "text", text: value }];
export const claudeLine = (type: string, message: object, more: object = {}): Line => ({ type, uuid: "u", isSidechain: false, timestamp: time(5), message: { role: type, ...message }, ...more });
export const droidLine = (role: string, content: unknown, more: object = {}): Line => ({ type: "message", id: "m", timestamp: time(5), message: { role, content, ...more } });

const writeLines = (place: (folder: string) => string): Kind["write"] => (home, folder, name, lines, changedAt) => {
  const path = `${home}/${place(folder)}/${name}.jsonl`;
  writeFileSync(path, lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
  utimesSync(path, new Date(changedAt), new Date(changedAt));
};
const claudePlace = (folder: string) => `.claude/projects/${folder.replace(/[^a-zA-Z0-9]/g, "-")}`;
const droidPlace = (folder: string) => `.factory/sessions/${folder.replaceAll("/", "-")}`;

export const claude: FileKind = {
  name: "Claude Code",
  create: createClaudeConversations,
  place: claudePlace,
  write: writeLines(claudePlace),
  fixture: "claude",
  received: (value, at = time(5)) => claudeLine("user", { content: value }, { timestamp: at, origin: { kind: "human" } }),
  reply: (value) => [claudeLine("assistant", { content: text(value), stop_reason: "end_turn" })],
  toolResult: (value) => claudeLine("user", { content: [{ type: "tool_result", content: value }, ...text(value)] }),
};
export const droid: FileKind = {
  name: "Droid",
  create: createDroidConversations,
  place: droidPlace,
  write: writeLines(droidPlace),
  fixture: "droid",
  received: (value, at = time(5)) => ({ ...droidLine("user", text(value)), timestamp: at }),
  reply: (value) => [droidLine("assistant", text(value)), { type: "agent_turn_outcome", turnId: "m", reason: "completed" }],
  toolResult: (value) => droidLine("user", [{ type: "tool_result", content: value }, ...text(value)]),
};

export const devin: Kind = {
  name: "Devin",
  create: createDevinConversations,
  write: (home, folder, name, lines, changedAt) => {
    const { database, session, node } = openDevin(home);
    database.prepare("delete from message_nodes where session_id = ?").run(name);
    session({ id: name, folder, changedAt: Date.parse(changedAt) / 1000 });
    lines.forEach((message, index) => node(name, { id: index + 1, parent: index || null, message, at: since / 1000 + 5 }));
    database.close();
  },
  received: (content) => ({ role: "user", content, metadata: { is_user_input: true } }),
  reply: (content) => [{ role: "assistant", content }],
  toolResult: (content) => ({ role: "tool", content }),
};

export function world(context: TestContext, { create, write }: Kind) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "agents-guild-")));
  context.after(() => rmSync(home, { recursive: true, force: true }));
  const folder = `${home}/a_work.folder`;
  [folder, `${home}/${claudePlace(folder)}`, `${home}/${droidPlace(folder)}`].forEach((path) => mkdirSync(path, { recursive: true }));
  return { home, folder, write: (name: string, lines: readonly Line[], changedAt = time(10)) => write(home, folder, name, lines, changedAt), conversations: create(home) };
}

export function filesOf(context: TestContext, kind: FileKind) {
  const { home, folder, ...rest } = world(context, kind);
  return { home, folder, ...rest, pathOf: (name: string) => `${home}/${kind.place(folder)}/${name}.jsonl` };
}

export const short = (entries: readonly Entry[]) => entries.map((entry) => {
  if (entry.kind === "received" || entry.kind === "reply") return `${entry.kind} ${entry.text}`;
  if (entry.kind === "began" || entry.kind === "notice") return entry.works ? `${entry.kind} ${entry.works.join("+")}` : entry.kind;
  if (entry.kind === "receipt") return `receipt ${entry.receipt}`;
  if (entry.kind === "answered") return `answered ${entry.parts.map(({ answer }) => answer).join("+")}`;
  if (entry.kind === "stepFailed") return `failed ${entry.call}`;
  if (entry.kind === "work") return `work ${entry.change.kind}`;
  return entry.kind === "step" ? `step ${entry.title}` : `ended ${entry.how}`;
});
export const fixture = (name: string) => readFileSync(new URL(`fixtures/conversations/${name}.jsonl`, import.meta.url), "utf8");
export const entriesOf = async (context: TestContext, kind: Kind, lines: readonly Line[]) => {
  const { write, conversations, folder } = world(context, kind);
  write("one", lines);
  return (await conversations.read(folder, "one", null)).entries;
};
