import { existsSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { pause } from "./session.mjs";

export const agent = `import { createInterface } from "node:readline"; import { fsyncSync, openSync, writeSync } from "node:fs";
const say = (state) => process.stdout.write("\\u001b]7501;state=" + state + ":app=stand-in\\u001b\\\\");
const file = openSync(process.argv[2], "a");
const write = (line) => { writeSync(file, line + "\\n"); if (process.argv[3] === "sync") fsyncSync(file); };
say("working"); setTimeout(() => say("idle"), 300);
createInterface({ input: process.stdin }).on("line", (line) => { say("working"); write(line); setTimeout(() => { write(line.replace("message", "answer")); say("done"); }, 1200); });`;

export function openQueue(path, synchronous = "full") {
  const database = new DatabaseSync(path);
  database.exec(`pragma journal_mode = wal; pragma synchronous = ${synchronous};
    create table if not exists sessions (id integer primary key, bot text not null, address text not null, created_ms integer not null, ended integer not null default 0);
    create unique index if not exists one_live_session on sessions (bot) where ended = 0;
    create table if not exists deliveries (id integer primary key, bot text not null, state text not null, session integer references sessions);
    create unique index if not exists one_open_delivery on deliveries (session) where state in ('sending', 'arrived', 'unconfirmed');`);
  return database;
}

export const count = (path, kind, id) => (existsSync(path) ? readFileSync(path, "utf8").split(`${kind}="${id}"`).length - 1 : 0);

async function until(check, longest) {
  const limit = Date.now() + longest;
  while (!check() && Date.now() < limit) await pause(50);
  return check();
}

export const liveSession = (queue) => queue.prepare("select * from sessions where ended = 0").get();
export const change = (queue, id, state) => queue.prepare("update deliveries set state = ? where id = ?").run(state, id);

export async function startAgent(session, queue, conversation, ...options) {
  const { address } = session.run("run", "--bg", "--json", "--no-parent", "--name", "bot", "--", process.execPath, `${session.root}/agent.mjs`, conversation, ...options);
  await until(() => session.run("get", "--json", address).status?.state === "idle", 5000);
  queue.prepare("insert into sessions (bot, address, created_ms) values ('bot', ?, ?)").run(address, session.run("get", "--json", address).created_ms);
}

async function finish(queue, conversation, id) {
  change(queue, id, "arrived");
  const isAnswered = await until(() => count(conversation, "answer", id) > 0, 5000);
  change(queue, id, isAnswered ? "finished" : "interrupted");
}

export async function deliverAll(session, queue, conversation, point) {
  while (true) {
    const { id: current, address } = liveSession(queue);
    const isHeld = queue.prepare("select 1 from deliveries where session = ? and state in ('sending', 'arrived', 'unconfirmed')").get(current);
    const next = queue.prepare("select id from deliveries where state = 'waiting' order by id limit 1").get();
    if (isHeld || !next) return false;
    const crashesHere = (name) => point === name && next.id === 2;
    if (crashesHere("before-claim")) return true;
    queue.prepare("update deliveries set state = 'sending', session = ? where id = ?").run(current, next.id);
    if (crashesHere("after-claim")) return true;
    session.run("send", "--json", "--", address, `<message="${next.id}">`);
    if (crashesHere("after-send")) return true;
    const isThere = await until(() => count(conversation, "message", next.id) > 0, 5000);
    if (crashesHere("after-arrival")) return true;
    if (crashesHere("after-answer")) {
      change(queue, next.id, "arrived");
      await until(() => count(conversation, "answer", next.id) > 0, 5000);
      return true;
    }
    if (isThere) await finish(queue, conversation, next.id);
    if (!isThere) change(queue, next.id, "unconfirmed");
  }
}

export async function recover(session, queue, conversation, ...options) {
  const known = liveSession(queue);
  const found = known && session.run("get", "--json", known.address);
  const isSameTerminal = found?.state === "live" && found.created_ms === known.created_ms;
  for (const { id } of queue.prepare("select id from deliveries where state in ('sending', 'arrived')").all()) {
    const isThere = await until(() => count(conversation, "message", id) > 0, isSameTerminal ? 3000 : 0);
    if (!isThere) change(queue, id, "unconfirmed");
    if (isThere && isSameTerminal) await finish(queue, conversation, id);
    if (isThere && !isSameTerminal) change(queue, id, count(conversation, "answer", id) > 0 ? "finished" : "interrupted");
  }
  if (isSameTerminal) return "same terminal";
  if (known) queue.prepare("update sessions set ended = 1 where id = ?").run(known.id);
  await startAgent(session, queue, conversation, ...options);
  return "new terminal";
}

export const describe = (queue, conversation) => queue.prepare("select id, state from deliveries order by id").all().map(({ id, state }) => `${id} ${state} (${count(conversation, "message", id)})`).join(", ");
