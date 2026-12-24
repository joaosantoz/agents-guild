import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type DevinNode = {
  readonly id: number;
  readonly parent: number | null;
  readonly message: object | string;
  readonly at: number;
  readonly summarizedFrom?: number;
};
export type DevinSession = { readonly id: string; readonly folder: string; readonly changedAt: number; readonly tip?: number | null; readonly isHidden?: boolean };

export const devinPath = (home: string) => `${home}/.local/share/devin/cli/sessions.db`;

export function openDevin(home: string, { isIndexed = true } = {}) {
  const path = devinPath(home);
  const isNew = !existsSync(path);
  mkdirSync(dirname(path), { recursive: true });
  const database = new DatabaseSync(path);
  if (isNew) {
    database.exec(`pragma page_size = 65536; pragma journal_mode = wal;
      create table sessions (id text primary key, working_directory text, hidden integer, last_activity_at integer, main_chain_id integer);
      create table message_nodes (session_id text, node_id integer, parent_node_id integer, chat_message text, created_at integer, metadata text${isIndexed ? ", unique (session_id, node_id)" : ""});
      create table tool_call_state (session_id text, tool_call_id text, tool_call_json text, tool_call_update_json text);`);
  }
  database.exec("pragma synchronous = off");
  const insert = database.prepare("insert into message_nodes values (?, ?, ?, ?, ?, ?)");
  return {
    database,
    session: ({ id, folder, changedAt, tip = null, isHidden = false }: DevinSession) => void database.prepare("insert or replace into sessions values (?, ?, ?, ?, ?)").run(id, folder, Number(isHidden), changedAt, tip),
    node: (session: string, { id, parent, message, at, summarizedFrom = undefined }: DevinNode) =>
      void insert.run(session, id, parent, typeof message === "string" ? message : JSON.stringify(message), at, JSON.stringify({ summarized_from: summarizedFrom ?? null })),
    fillOnRead: () =>
      database.exec(`alter table message_nodes rename to written_nodes;
        create view message_nodes as select rowid as rowid, session_id, node_id, parent_node_id, created_at, metadata,
          chat_message || printf('%*s', coalesce(json_extract(chat_message, '$.bytes') - octet_length(chat_message), 0), '') as chat_message from written_nodes`),
    call: (session: string, id: string, title: string) => void database.prepare("insert into tool_call_state values (?, ?, ?, ?)").run(session, id, JSON.stringify({ title: "Older title" }), JSON.stringify({ title })),
  };
}
