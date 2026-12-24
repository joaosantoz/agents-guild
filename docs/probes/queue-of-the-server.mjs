import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createClaude } from "../../server/adapters/claude/agent.ts";
import { createFolders } from "../../server/adapters/files/folders.ts";
import { createTerminals } from "../../server/adapters/hc/terminals.ts";
import { openTeam } from "../../server/adapters/sqlite/team.ts";
import { afterEvent } from "../../server/core/team/delivery.ts";
import { createDelivering } from "../../server/core/team/delivering.ts";
import { deliveryRules } from "../../server/core/team/queue.ts";
import { createSessions } from "../../server/core/team/sessions.ts";
import { pause, privateSession } from "./session.mjs";

const points = ["before-claim", "after-claim", "after-send", "after-arrival", "after-answer"];
const standIn = `import { appendFileSync } from "node:fs";
const say = (state) => process.stdout.write("\\u001b]7501;state=" + state + ":app=stand-in\\u001b\\\\");
const write = (entry) => appendFileSync(process.argv[2], JSON.stringify(entry) + "\\n");
process.stdin.setRawMode(true);
let typed = "";
say("working"); setTimeout(() => say("idle"), 300);
process.stdin.on("data", (keys) => {
  typed += keys;
  if (!/<\\/guild>[^]*\\r$/.test(typed)) return;
  const text = typed.replaceAll(/\\u001b\\[20[01]~/g, "").replaceAll("\\r", "\\n").trim();
  typed = "";
  say("working");
  write({ kind: "received", text });
  setTimeout(() => { write({ kind: "reply", text: "Answer" }); write({ kind: "ended", how: "complete", reason: null, isTemporary: false }); say("done"); }, 1200);
});`;

const entriesIn = (path) => (existsSync(path) ? readFileSync(path, "utf8").trim().split("\n").filter(Boolean).map((line, index) => ({ ...JSON.parse(line), id: String(index), atMilliseconds: Date.now() })) : []);

function conversationsIn(path) {
  return {
    exists: async () => false,
    readPage: async () => null,
    find: async (_folder, mark) => {
      const entries = entriesIn(path);
      const index = entries.findIndex(({ kind, text }) => kind === "received" && text.includes(`id="${mark}"`));
      return index === -1 ? null : { conversation: "one", position: String(index), arrivedAtMilliseconds: Date.now() };
    },
    read: async (_folder, _conversation, position) => {
      const entries = entriesIn(path);
      return { entries: entries.slice(Number(position)), position: String(entries.length), startsAgain: false, hasMore: false };
    },
  };
}

async function serve(root, program, point) {
  const conversation = `${root}/conversation`;
  const crash = () => process.kill(process.pid, "SIGKILL");
  const team = await openTeam({ folder: `${root}/team`, now: Date.now, rules: deliveryRules });
  if (!team.store.projects().length) {
    mkdirSync(`${root}/bot`);
    writeFileSync(`${root}/bot/AGENTS.md`, "One");
    team.store.createProject({ name: "one", cardPrefix: "ONE" });
    team.store.createBot({ project: 1, name: "ana", agent: "claude", folder: `${root}/bot`, description: "", reusesFolder: false }, Date.now());
    team.notes.add({ kind: "user", project: 1 }, { text: "Example", sameAs: "Example", isDecision: true }, 50, Date.now());
    [1, 2, 3].forEach((number) => team.queue.saveUserMessage({ project: 1, to: [1], text: `message ${number}` }, Date.now()));
  }
  const terminals = createTerminals({ command: program, environment: process.env });
  const agent = createClaude([process.execPath, `${root}/agent.mjs`, conversation]);
  const programs = new Map([["claude", { agent, conversations: conversationsIn(conversation) }]]);
  const sessions = createSessions({ team: team.id, store: team.store, sessions: team.sessions, terminals, folders: createFolders(), agents: [agent], programs, now: Date.now, newConversation: randomUUID });
  const second = () => team.queue.openOf(1).some(({ id }) => id === 2);
  const queue = {
    ...team.queue,
    claim: (bot, choose, now, instructions) =>
      team.queue.claim(bot, (line) => {
        const choice = choose(line);
        if (point === "before-claim" && choice.claimed?.delivery.id === 2) crash();
        return choice;
      }, now, instructions),
    change: (delivery, decide, now) => {
      if (point === "after-arrival" && delivery === 2 && decide(team.queue.openOf(1)[0], now)?.delivery.state === "arrived") crash();
      if (point === "after-answer" && delivery === 2 && decide(team.queue.openOf(1)[0], now)?.delivery.state === "finished") crash();
      return team.queue.change(delivery, decide, now);
    },
  };
  const send = async (...sent) => {
    if (point === "after-claim" && second()) crash();
    const report = await terminals.send(...sent);
    if (point === "after-send" && second()) crash();
    return report;
  };
  const delivering = createDelivering({
    team: team.id, sessions: team.sessions, queue, live: sessions, terminals: { read: terminals.read, send }, folders: createFolders(), programs,
    boxOf: () => ({ wasStopped: false, hasTypedText: false, uses: 0 }),
    now: Date.now,
    after: (milliseconds, run) => {
      const timer = setTimeout(run, milliseconds);
      return () => clearTimeout(timer);
    },
    newMark: randomUUID,
    onError: (_bot, error) => console.error(error),
  });
  if (!team.sessions.bot(1).session) await sessions.turnOn(1);
  process.on("message", () => {
    const doubt = team.queue.openOf(1).find(({ state }) => state === "unconfirmed");
    if (doubt) team.queue.change(doubt.id, (delivery, now) => afterEvent(delivery, { kind: "cancelled", by: "user" }, now), Date.now());
    const session = team.sessions.bot(1).session;
    if (session) team.queue.emptyBox(session.id);
  });
  while (true) {
    await sessions.look(1).catch(() => undefined);
    delivering.lookAtAll();
    const open = team.queue.openOf(1);
    if (open.some(({ id }) => id === 1)) writeFileSync(`${root}/bot/AGENTS.md`, "Two");
    const isSettled = !team.queue.hasWaiting(1) && !open.length;
    const isHeld = open.some(({ state }) => state === "unconfirmed");
    process.send({ isSettled, isHeld, isAnotherWaiting: open.length > 1 || team.queue.hasWaiting(1) });
    await pause(200);
  }
}

function startServer({ root, environment }, program, point) {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "serve", root, program, point], { env: environment, stdio: ["ignore", "inherit", "inherit", "ipc"] });
  return { child, died: new Promise((resolve) => child.once("exit", resolve)) };
}

async function describe({ root }) {
  const { DatabaseSync } = await import("node:sqlite");
  const database = new DatabaseSync(`${root}/team/team.db`, { readOnly: true });
  const rows = database.prepare("select delivery.id, delivery.state, message.text from delivery join message on message.id = delivery.message where message.author = 'user' order by delivery.id").all();
  database.close();
  const received = entriesIn(`${root}/conversation`).filter(({ kind }) => kind === "received");
  const partsOf = (copies) => [["<guild-instructions>", ", with the notice"], ["<guild-team-notes>", ", with notes"]].map(([tag, name]) => (copies.some((entry) => entry.text.includes(tag)) ? name : "")).join("");
  const copiesOf = (text) => received.filter((entry) => entry.text.includes(`\n${text}\n`));
  return rows.map(({ id, state, text }) => `${id} ${state} (${copiesOf(text).length}${partsOf(copiesOf(text))})`).join(", ");
}

async function until(server, isReached) {
  await new Promise((resolve) => server.child.on("message", (state) => isReached(state) && resolve()));
}

async function attempt(program, crash) {
  const [what, point = "none"] = crash.split(" ");
  const session = privateSession(program);
  writeFileSync(`${session.root}/agent.mjs`, standIn);
  const first = startServer(session, program, point);
  if (what !== "none") await first.died;
  if (what === "machine") session.killEverything();
  await pause(300);
  const second = what === "none" ? first : startServer(session, program, "none");
  let isHeld = false;
  await until(second, (state) => (isHeld = state.isHeld && (what === "server" || !state.isAnotherWaiting)) || state.isSettled);
  const before = await describe(session);
  let after = "";
  if (isHeld) {
    second.child.send("cancel");
    await until(second, ({ isSettled }) => isSettled);
    after = `; after the user cancels it: ${await describe(session)}`;
  }
  second.child.kill("SIGKILL");
  await second.died;
  session.end();
  return `${crash}: ${before}${after}`;
}

async function compare(program) {
  const crashes = ["none", ...points.flatMap((point) => [`server ${point}`, `machine ${point}`])];
  console.log("state of each message, its copies in the conversation, and if it carried the notes or the notice of AGENTS.md");
  await Promise.all(crashes.map(async (crash) => console.log(await attempt(program, crash))));
}

const [first, root, program, point] = process.argv.slice(2);
await (first === "serve" ? serve(root, program, point) : compare(first ?? "hc"));
