import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { setImmediate } from "node:timers/promises";

const busyMilliseconds = 200;
const longestBlock = 10;

export type Session = { readonly id: string; readonly tip: number | null; readonly changedAtMilliseconds: number };
export type Node = { readonly id: number; readonly row: number; readonly isSummary: boolean; readonly atMilliseconds: number; readonly bytes: number };
export type Message = { readonly role: string | null; readonly isTyped: boolean; readonly text: string; readonly calls: string | null };

export type Snapshot = {
  readonly sessions: (folders: readonly string[]) => readonly Session[];
  readonly chain: (session: Session) => Promise<readonly Node[]>;
  readonly mentions: (node: Node, text: string) => boolean;
  readonly message: (node: Node) => Message | null;
  readonly titles: (session: Session, calls: readonly string[]) => ReadonlyMap<string, string>;
  readonly pause: () => Promise<void>;
};

const sessionsQuery = "select id, main_chain_id as tip, last_activity_at as changed from sessions where hidden = 0 and working_directory in (select value from json_each(?)) order by last_activity_at desc";
const nodesQuery = "select rowid as row, node_id as id, parent_node_id as parent, json_extract(metadata, '$.summarized_from') as summarized, created_at as created, octet_length(chat_message) as bytes from message_nodes where session_id = ?";
const messageQuery = `
  select json_extract(chat_message, '$.role') as role, json_extract(chat_message, '$.metadata.is_user_input') as typed, json_extract(chat_message, '$.tool_calls') as calls,
    case when json_extract(chat_message, '$.role') in ('user', 'assistant') and json_type(chat_message, '$.content') = 'text' then json_extract(chat_message, '$.content') end as text
  from message_nodes where rowid = ? and json_valid(chat_message)`;
const titlesQuery = `
  select tool_call_id as id, coalesce(json_extract(tool_call_update_json, '$.title'), json_extract(tool_call_json, '$.title')) as title
  from tool_call_state where session_id = ? and tool_call_id in (select value from json_each(?))`;

function numberOf(value: unknown): number {
  if (typeof value !== "number") throw new Error("The database of Devin has a format that isn't known");
  return value;
}

const optionalNumberOf = (value: unknown): number | null => (value === null ? null : numberOf(value));
const millisecondsOf = (value: unknown): number => (numberOf(value) > 1e11 ? numberOf(value) : numberOf(value) * 1000);
const textOf = (value: unknown): string | null => (typeof value === "string" ? value : null);

function chainFrom(tip: number | null, nodes: ReadonlyMap<number, Node & { readonly previous: number | null }>): readonly Node[] {
  const chain = new Set<Node>();
  let id = tip;
  while (id !== null) {
    const node = nodes.get(id);
    if (!node) throw new Error("A message of the conversation is missing in the database of Devin");
    if (chain.has(node)) throw new Error("The messages of the conversation go in a circle in the database of Devin");
    chain.add(node);
    id = node.previous;
  }
  return [...chain].toReversed();
}

function snapshotOf(database: DatabaseSync): Snapshot {
  const message = database.prepare(messageQuery);
  const mention = database.prepare("select instr(chat_message, ?) > 0 as found from message_nodes where rowid = ?");
  let lastPause = performance.now();

  const pause = async () => {
    if (performance.now() - lastPause < longestBlock) return;
    await setImmediate();
    lastPause = performance.now();
  };

  return {
    pause,
    sessions: (folders) => database.prepare(sessionsQuery).all(JSON.stringify(folders)).map(({ id, tip, changed }) => ({ id: String(id), tip: optionalNumberOf(tip), changedAtMilliseconds: millisecondsOf(changed) })),
    chain: async ({ id: session, tip }) => {
      const nodes = new Map<number, Node & { readonly previous: number | null }>();
      let newest: number | null = null;
      for (const { row, id, parent, summarized, created, bytes } of database.prepare(nodesQuery).iterate(session)) {
        const node = numberOf(id);
        nodes.set(node, { id: node, row: numberOf(row), previous: optionalNumberOf(summarized) ?? optionalNumberOf(parent), isSummary: summarized !== null, atMilliseconds: millisecondsOf(created), bytes: numberOf(bytes) });
        newest = Math.max(newest ?? node, node);
        await pause();
      }
      return chainFrom(tip ?? newest, nodes);
    },
    mentions: ({ row }, text) => mention.get(text, row)?.found === 1,
    message: ({ row }) => {
      const found = message.get(row);
      return found ? { role: textOf(found.role), isTyped: found.typed === 1, text: textOf(found.text) ?? "", calls: textOf(found.calls) } : null;
    },
    titles: ({ id: session }, calls) => new Map(database.prepare(titlesQuery).all(session, JSON.stringify(calls)).map(({ id, title }) => [String(id), textOf(title) ?? ""])),
  };
}

export async function readDatabase<Result>(path: string, use: (snapshot: Snapshot) => Promise<Result>): Promise<Result> {
  await access(path, constants.R_OK);
  const database = new DatabaseSync(path, { readOnly: true, timeout: busyMilliseconds });
  try {
    database.exec("begin");
    return await use(snapshotOf(database));
  } finally {
    database.close();
  }
}
