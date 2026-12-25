import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { createClaude } from "../server/adapters/claude/agent.ts";
import { createClaudeBackground } from "../server/adapters/claude/background.ts";
import { createClaudeModels } from "../server/adapters/claude/models.ts";
import { createClaudeRest } from "../server/adapters/claude/rest.ts";
import { createClaudeConversations } from "../server/adapters/claude/conversations.ts";
import { createFolders } from "../server/adapters/files/folders.ts";
import { createTerminals } from "../server/adapters/hc/terminals.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { AcceptedWorks } from "../server/core/ports/models.ts";
import type { Terminal } from "../server/core/ports/terminals.ts";
import { followBackground } from "../server/core/team/background.ts";
import { createMessages } from "../server/core/messages/messages.ts";
import { formatAddress } from "../server/core/ports/address.ts";
import { createDelivering } from "../server/core/team/delivering.ts";
import { createModelChanges } from "../server/core/team/model-changes.ts";
import { turnOfBot } from "../server/core/team/bot-turn.ts";
import { createSaid } from "../server/core/team/said.ts";
import { createSessions } from "../server/core/team/sessions.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { marksIn } from "../server/core/ports/conversations.ts";
import { inShell } from "../server/core/team/command-file.ts";
import { answerText, failedCheckText, reminderText, runText } from "../server/core/team/run-text.ts";
import { turnOf } from "../server/core/team/turn.ts";
import { madeUpApi, madeUpKey } from "./fakes/claude-api.ts";
import { privateSession, realHc } from "./sessions.ts";
import { rowsIn } from "./team-folders.ts";

function realClaude(): string | null {
  try {
    return execFileSync("/bin/sh", ["-c", "command -v claude"], { encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

const hc = realHc();
const program = realClaude();
const skip = (hc === null && "hc isn't installed") || (program === null && "Claude Code isn't installed");
const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;
const pause = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function eventually<Value>(what: string, look: () => Promise<Value | null>): Promise<Value> {
  const limit = Date.now() + 20_000;
  while (Date.now() < limit) {
    const value = await look();
    if (value !== null) return value;
    await pause(100);
  }
  throw new Error(`waited too long for ${what}`);
}

const refusedModel = "claude-haiku-5-5";

async function claudeTeam(context: TestContext, pathIn?: (home: string) => string) {
  const api = await madeUpApi(context, new Set([refusedModel]));
  const session = privateSession(context, hc ?? "");
  const home = `${session.folder}/home`;
  const folder = `${session.folder}/ant`;
  mkdirSync(folder);
  mkdirSync(`${session.folder}/bin`);
  const command = `${session.folder}/bin/claude`;
  const path = pathIn?.(home);
  writeFileSync(`${home}/.claude.json`, JSON.stringify({ hasCompletedOnboarding: true, theme: "dark", customApiKeyResponses: { approved: [madeUpKey.slice(-20)], rejected: [] }, projects: { [folder]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } } }));
  writeFileSync(command, `#!/bin/sh\nexport ANTHROPIC_API_KEY=${madeUpKey} ANTHROPIC_BASE_URL=${api} CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 DISABLE_AUTOUPDATER=1\nexec ${quoted(program ?? "")} "$@"\n`, { mode: 0o755 });

  const team = await openTeam({ rules: deliveryRules, folder: `${session.folder}/team`, now: Date.now });
  context.after(team.close);
  team.store.createProject({ name: "one", cardPrefix: "ONE" });
  assert.equal(team.store.createBot({ project: 1, name: "ant", agent: "claude", folder, description: "", reusesFolder: false }, Date.now()).kind, "created");
  const terminals = createTerminals(session.options);
  const agent = createClaude([command]);
  const conversations = createClaudeConversations(home);
  mkdirSync(`${home}/.claude`);
  writeFileSync(`${home}/.claude/settings.json`, JSON.stringify({ permissions: { disableAutoMode: "disable", allow: ["Bash(sleep:*)", "Bash(* card result *)", "Bash(* message biscuit *)", "Agent"] } }));
  const programs = new Map([["claude", { agent, conversations, background: createClaudeBackground(home), rest: createClaudeRest(home), models: createClaudeModels([command], { ...process.env, HOME: home }) }]]);
  const said = createSaid({ store: team.said, sentWith: team.queue.sentWith });
  const background = followBackground({
    store: team.background, said, programs, now: Date.now, onChange: () => undefined, onError: (_bot, error) => assert.fail(String(error)),
    after: (_milliseconds, run) => {
      const timer = setTimeout(run, 200);
      return () => clearTimeout(timer);
    },
  });
  // The session ends these before it deletes its folder. A context.after of this test would run later.
  session.servers.push(background.stop);
  const works = () => {
    const view = background.viewOf(1, team.sessions.bot(1)?.session?.id ?? null);
    return view.kind === "known" ? view.works.map(({ name }) => name) : view.kind;
  };
  const turn = async () => {
    const open = team.sessions.bot(1)?.session?.id ?? null;
    return turnOfBot(open !== null, await terminal(), background.stepOf(1, open));
  };
  const sessions = createSessions({ background, team: team.id, store: team.store, sessions: team.sessions, models: team.models, terminals, folders: createFolders(), ...(path !== undefined && { command: path }), agents: [agent], programs, now: Date.now, newConversation: randomUUID });
  const terminal = async (): Promise<Terminal | null> => {
    const known = team.sessions.bot(1)?.session?.terminal;
    return known ? terminals.read(known.address) : null;
  };
  const ready = () => eventually("the bot to be ready", async () => {
    const now = await terminal();
    return now && sessions.stateOf(1, now)?.kind === "ready" && now.status?.state !== "working" ? now : null;
  });
  const typeIn = ({ session: { address } }: Terminal, text: string) => void session.run("send", "--json", "--", address.terminal, text);
  const type = async (text: string) => typeIn(await ready(), text);
  // With a command in the background, hc shows the agent as working until the command ends.
  const typeWhileItWorks = async (text: string) => typeIn((await terminal()) ?? assert.fail("no terminal"), text);
  const send = async (mark: string, words = "hello", write = type) => {
    await write(`<guild id="${mark}" from="user">\n${words}\n</guild>`);
    return eventually(`the message ${mark}`, () => sessions.followConversation(1, mark, 0));
  };
  const written = () => readdirSync(`${home}/.claude/projects/${folder.replace(/[^a-zA-Z0-9]/g, "-")}`).filter((name) => name.endsWith(".jsonl"));
  const textOf = (conversation: string) => readFileSync(`${home}/.claude/projects/${folder.replace(/[^a-zA-Z0-9]/g, "-")}/${conversation}.jsonl`, "utf8");
  const pidOf = ({ session: { address } }: Terminal) => Number(JSON.parse(session.run("get", "--json", address.terminal)).pid);
  const entriesOf = async (conversation: string) => (await conversations.read(folder, conversation, null)).entries;
  const startQueue = () => {
    const delivering = createDelivering({
      team: team.id, live: sessions, programs, sessions: team.sessions, queue: team.queue, terminals, folders: createFolders(),
      boxOf: () => ({ wasStopped: false, hasTypedText: false, uses: 0 }), isAtRest: background.isAtRest, lookForRest: background.lookForRest,
      now: Date.now, newMark: () => randomUUID().slice(0, 12), onError: (_bot, error) => assert.fail(String(error)),
      after: (milliseconds, run) => {
        const timer = setTimeout(run, milliseconds);
        return () => clearTimeout(timer);
      },
    });
    const looks = setInterval(() => delivering.look(1), 300);
    session.servers.push(() => {
      clearInterval(looks);
      return delivering.stop();
    });
    return { write: (text: string) => team.queue.saveUserMessage({ project: 1, to: [1], text }, Date.now()) };
  };
  const answers = () => rowsIn(`${session.folder}/team/team.db`, "select state || ': ' || coalesce((select text from message where message.id = delivery.answer), '') from delivery order by id").flat();
  // The parts of the server that change a model, as in main.ts. One reading of hc each 200 ms stands for its notices.
  const startModels = async () => {
    let listed: readonly Terminal[] = [];
    const read = async () => void (listed = await terminals.list());
    await read();
    const reads = setInterval(() => void read().catch(() => undefined), 200);
    const settled: number[] = [];
    const models = createModelChanges({
      models: team.models, sessions: team.sessions, live: sessions, programs, background, terminals, listed: () => listed, boxOf: () => ({ wasStopped: false, hasTypedText: false, uses: 0 }), now: Date.now,
      onChange: () => undefined, onSettled: (bot) => void settled.push(bot), onError: (_bot, error) => assert.fail(String(error)),
      after: (milliseconds, run) => {
        const timer = setTimeout(run, milliseconds);
        return () => clearTimeout(timer);
      },
    });
    models.start();
    session.servers.push(async () => {
      clearInterval(reads);
      models.stop();
    });
    const change = (model: string, effort: string, accepts: AcceptedWorks = { kind: "wait" }) => {
      const asked = models.change(1, { request: randomUUID(), to: { model, effort }, accepts });
      return asked.kind === "saved" ? asked.change : assert.fail(asked.kind);
    };
    const reaches = (kind: string) => eventually(`the change to be ${kind}`, async () => {
      const view = models.viewOf(1);
      return view?.change?.kind === kind ? view : null;
    });
    const uses = (model: string, effort: string) => eventually(`an answer of ${model}, and not ${JSON.stringify(models.viewOf(1)?.now)}`, async () => {
      const present = models.viewOf(1)?.now;
      return present?.kind === "answered" && present.model === model && present.effort === effort ? true : null;
    });
    return { models, change, reaches, uses };
  };
  return { agent, home, startModels, folder, startQueue, answers, sessions, team, terminals, terminal, ready, type, typeWhileItWorks, send, written, textOf, entriesOf, pidOf, background, works, said, turn };
}

test("real Claude Code: a bot receives /clear, is killed and returns in its last conversation", { skip, timeout: 90_000 }, async (context) => {
  const { sessions, team, terminals, terminal, ready, type, send, written, textOf, pidOf } = await claudeTeam(context);
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  const first = await send("one");
  assert.equal(first.conversation, team.sessions.lastConversation(1));
  await type("/clear");
  await pause(1500);
  const second = await send("two");
  assert.notEqual(second.conversation, first.conversation);

  const before = await ready();
  process.kill(pidOf(before), "SIGKILL");
  const after = await eventually("another terminal", async () => {
    await sessions.look(1);
    const now = await terminal();
    return now?.isLive && now.session.createdAtMilliseconds !== before.session.createdAtMilliseconds ? now : null;
  });
  assert.deepEqual(after.command.slice(1), ["--resume", second.conversation]);
  const third = await send("three");
  assert.equal(third.conversation, second.conversation);
  assert.match(textOf(second.conversation), /two[\s\S]*three/);
  assert.equal(written().length, 2);
  assert.equal((await terminals.list()).filter(({ isLive }) => isLive).length, 1);

  await type("/exit");
  await eventually("the bot to be off", async () => {
    await sessions.look(1);
    return sessions.stateOf(1, null)?.kind === "off" || null;
  });
  assert.deepEqual(sessions.stateOf(1, null), { kind: "off", reason: "terminal closed" });
  await sessions.turnOn(1);
  await ready();
  assert.equal(await sessions.turnOff(1), "turnedOff");
  assert.equal((await terminals.list()).filter(({ isLive }) => isLive).length, 0);
  assert.deepEqual(sessions.stateOf(1, null), { kind: "off", reason: null });
});

test("real Claude Code: a command in the background appears until it ends, passes a /clear and doesn't return after a kill", { skip, timeout: 90_000 }, async (context) => {
  const { sessions, terminal, ready, typeWhileItWorks, send, pidOf, background, works } = await claudeTeam(context);
  const shows = (expected: readonly string[]) => eventually(`the works ${expected.join()}, and not ${JSON.stringify(works())}`, async () => (JSON.stringify(works()) === JSON.stringify(expected) ? true : null));
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  background.start();
  await send("one", "in the background: sleep 4");
  await shows(["Made-up sleep 4"]);
  await shows([]);

  const first = await send("two", "in the background: sleep 25");
  await shows(["Made-up sleep 25"]);
  await eventually("hc to show the command", async () => ((await terminal())?.status?.state === "working" ? true : null));
  await pause(1500);
  await typeWhileItWorks("/clear");
  await eventually("the new conversation", async () => (works() === "notKnown" ? true : null));
  assert.notEqual((await send("three", "hello", typeWhileItWorks)).conversation, first.conversation);
  await shows(["Made-up sleep 25"]);

  const before = (await terminal()) ?? assert.fail("no terminal");
  process.kill(pidOf(before), "SIGKILL");
  await eventually("another terminal", async () => {
    await sessions.look(1);
    const now = await terminal();
    return now?.isLive && now.session.createdAtMilliseconds !== before.session.createdAtMilliseconds ? now : null;
  });
  await ready();
  await shows([]);
  await send("four");
  await shows([]);
  assert.equal(await sessions.turnOff(1), "turnedOff");
});

test("real Claude Code: a bot thinks, runs a command, and leaves its answer not seen when the turn ends", { skip, timeout: 60_000 }, async (context) => {
  const { sessions, background, send, said, turn } = await claudeTeam(context);
  const reaches = (expected: object) => eventually(`the turn ${JSON.stringify(expected)}`, async () => (JSON.stringify(await turn()) === JSON.stringify(expected) ? true : null));
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  background.start();
  await send("one", "take 3 s");
  await reaches({ kind: "running", doing: "thinking" });
  await reaches({ kind: "none" });
  await send("two", "in the turn: sleep 4");
  await reaches({ kind: "running", doing: "command" });
  assert.equal(said.viewOf(1).lastMessage?.author.kind, "user");
  await reaches({ kind: "none" });
  const { lastMessage, unseenAnswer } = await eventually("the answer", async () => (said.viewOf(1).lastMessage?.author.kind === "self" && said.viewOf(1).unseenAnswer ? said.viewOf(1) : null));
  assert.equal(lastMessage?.text, "made-up answer");
  said.see(1, unseenAnswer?.atMilliseconds ?? 0);
  assert.equal(said.viewOf(1).unseenAnswer, null);
  assert.equal(await sessions.turnOff(1), "turnedOff");
});

test("real Claude Code: the turn that the end of a command begins doesn't replace the answer, and a message of several lines arrives without marks", { skip, timeout: 60_000 }, async (context) => {
  const { sessions, ready, send, textOf, entriesOf } = await claudeTeam(context);
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  const { conversation } = await send("one", "in the background: sleep 3");
  await eventually("the turn of the command", async () => (textOf(conversation).includes("the command ended") ? true : null));
  await ready();
  const entries = await entriesOf(conversation);
  assert.deepEqual(entries.flatMap((entry) => (entry.kind === "reply" ? [entry.text] : [])), ["made-up answer", "the command ended"]);
  const turn = turnOf(entries, "one");
  assert.deepEqual([turn.kind === "finished" && turn.answer, turn.kind === "finished" && turn.works?.map(({ kind, name }) => [kind, name])], ["made-up answer", [["command", "Made-up sleep 3"]]]);
  await send("two", "line 1\nline 2");
  assert.deepEqual((await entriesOf(conversation)).flatMap((entry) => (entry.kind === "received" ? [entry.text] : [])).at(-1), '<guild id="two" from="user">\nline 1\nline 2\n</guild>');
  assert.equal(await sessions.turnOff(1), "turnedOff");
});

test("real Claude Code: a bot runs the command of a result exactly as each text gives it", { skip, timeout: 60_000 }, async (context) => {
  const { sessions, home, send, ready } = await claudeTeam(context);
  const path = `${home}/a team/bin/team`;
  mkdirSync(`${home}/a team/bin`, { recursive: true });
  writeFileSync(path, `#!/bin/sh\necho "$@" >> "$0.ran"\n`, { mode: 0o755 });
  const team = inShell(path);
  const texts = [
    runText({ team, key: "ONE-1", run: 1, card: { title: "Example", details: "", doneWhen: "" }, history: [], nameOf: String }) ?? "",
    reminderText({ team, key: "ONE-1", run: 2, allowsWorktree: false }),
    answerText({ team, key: "ONE-1", run: 3, question: "Which?", answer: "The first", allowsWorktree: false }),
    failedCheckText({ team, key: "ONE-1", run: 4, how: { state: "failed", ending: "exit code", code: 1 }, command: "npm test", folder: "/x", isWorktree: false, allowsWorktree: false, output: "", failures: 1, mostFailures: 4 }),
  ];
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  const ran = () => (existsSync(`${path}.ran`) ? readFileSync(`${path}.ran`, "utf8").trim().split("\n") : []);
  for (const [index, text] of texts.entries()) {
    await send(`text-${index}`, text);
    await eventually(`the command ${index + 1}`, async () => (ran().length === index + 1 ? true : null));
    await ready();
  }
  assert.deepEqual(ran(), [1, 2, 3, 4].map((run) => `card result ONE-1 --run ${run} done It works`));
  assert.equal(await sessions.turnOff(1), "turnedOff");
});

test("real Claude Code: a bot with its own AGENTS.md writes with the command of the team, in a conversation from before, after a summary, a restart and in a new one", { skip, timeout: 120_000 }, async (context) => {
  const { sessions, home, folder, send, type, ready, startQueue, written, answers } = await claudeTeam(context, (place) => `${place}/my team/bin/team`);
  const path = `${home}/my team/bin/team`;
  mkdirSync(`${home}/my team/bin`, { recursive: true });
  writeFileSync(path, `#!/bin/sh\necho "$@" >> "$0.ran"\n`, { mode: 0o755 });
  const [file, own] = [`${folder}/AGENTS.md`, "# ant\n\nMy own rules.\n"];
  const ran = () => (existsSync(`${path}.ran`) ? readFileSync(`${path}.ran`, "utf8").trim().split("\n") : []);
  const reopen = async () => {
    assert.equal(await sessions.turnOff(1), "turnedOff");
    assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
    await ready();
  };
  // With the path in its file, the bot opens as it did before the app gave the text.
  writeFileSync(file, `${own}${path}`);
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  await send("before");
  writeFileSync(file, own);
  await reopen();
  const { write: writeTo } = startQueue();
  const says = async (where: string) => {
    const [before, done] = [ran().length, answers().length];
    writeTo("write to biscuit");
    await eventually("the command", async () => (ran().length > before ? true : null));
    await eventually("the end of the turn", async () => (String(answers()[done]).startsWith("finished") ? true : null));
    assert.equal(ran().at(-1), `message biscuit ${where}`);
    await ready();
  };
  await says("system 0, messages 1");
  await says("system 0, messages 1");
  await type("/compact");
  await pause(1500);
  await says("system 1, messages 0");
  await reopen();
  await says("system 1, messages 0");
  assert.equal(await sessions.turnOff(1), "turnedOff");
  written().forEach((name) => rmSync(`${home}/.claude/projects/${folder.replace(/[^a-zA-Z0-9]/g, "-")}/${name}`));
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  await says("system 1, messages 0");
  await says("system 1, messages 0");
  assert.equal(readFileSync(file, "utf8"), own);
  assert.equal(await sessions.turnOff(1), "turnedOff");
});

test("real Claude Code: a message that begins with ! arrives as text, and runs nothing", { skip, timeout: 60_000 }, async (context) => {
  const { agent, folder, terminals, entriesOf } = await claudeTeam(context);
  const conversation = randomUUID();
  const address = await terminals.open({ machine: null, name: "maple", directory: folder, labels: {}, command: agent.beginCommand(conversation) });
  const messages = createMessages({ terminals, agents: [agent], isReachable: () => true, answers: async () => true, onChange: () => undefined, listed: () => null, now: Date.now });
  const ready = () => eventually("the agent to be ready", async () => {
    const now = await terminals.read(address);
    return now?.status?.state === "idle" || now?.status?.state === "done" ? now : null;
  });
  const { session } = await ready();
  await pause(1500);
  messages.created(session);
  const received = async () => (await entriesOf(conversation).catch(() => [])).flatMap((entry) => (entry.kind === "received" ? [entry.text] : []));
  const files = () => ["made", "second"].filter((name) => existsSync(`${folder}/${name}`));
  const texts = [`!touch ${folder}/made`, `!touch ${folder}/made\n!touch ${folder}/second`];
  for (const [index, text] of texts.entries()) {
    await ready();
    assert.deepEqual(await messages.send({ id: String(index), address: formatAddress(address), createdAtMilliseconds: session.createdAtMilliseconds, text }), { kind: "sent" });
    await eventually("the message, or what it ran", async () => ((await received()).length > index || files().length ? true : null));
    assert.deepEqual(files(), []);
  }
  assert.deepEqual(await received(), texts.map((text) => ` ${text}`));
  await ready();
  assert.deepEqual(files(), []);
});

const leavesRunning: Readonly<Record<string, (index: number) => string>> = {
  commands: (index) => `in the background: sleep ${70 + index}`,
  subagents: (index) => `with a subagent: ${70 + index}`,
};
Object.entries(leavesRunning).forEach(([name, messageOf]) => {
  test(`real Claude Code: a message arrives and is answered while only ${name} run, six times`, { skip, timeout: 90_000 }, async (context) => {
    const { team, sessions, ready, terminal, background, works, startQueue, answers, entriesOf } = await claudeTeam(context);
    assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
    background.start();
    await ready();
    const { write } = startQueue();
    for (const index of Array.from({ length: 7 }).keys()) {
      write(messageOf(index));
      await eventually(`the answer to the message ${index}`, async () => (String(answers()[index]).startsWith("finished") ? true : null));
      assert.deepEqual([works().length, (await terminal())?.status?.state], [index + 1, "working"]);
    }
    assert.deepEqual(new Set(answers()), new Set(["finished: made-up answer"]));
    const entries = await entriesOf(team.sessions.bot(1)?.session?.conversation ?? "");
    const marks = entries.flatMap((entry) => (entry.kind === "received" ? marksIn(entry.text) : []));
    const left = marks.map((mark) => turnOf(entries, mark, true)).map((turn) => (turn.kind === "finished" ? turn.works?.map(({ kind }) => kind) : turn.kind));
    assert.deepEqual(left, marks.map(() => [name === "commands" ? "command" : "subagent"]));
    assert.equal(marks.length, 7);
    assert.equal(await sessions.turnOff(1), "turnedOff");
  });
});

test("real Claude Code: a bot changes its model in the same conversation, undoes it, and one that is refused changes nothing", { skip, timeout: 120_000 }, async (context) => {
  const { sessions, background, terminal, startModels, startQueue, answers, written, home, folder, terminals } = await claudeTeam(context);
  const settings = () => readFileSync(`${home}/.claude/settings.json`, "utf8");
  const before = settings();
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  background.start();
  const { models, change, reaches, uses } = await startModels();
  const { write } = startQueue();
  const answered = (count: number) => eventually(`${count} answers`, async () => (answers().filter((state) => state === "finished: made-up answer").length === count ? true : null));
  write("one");
  await answered(1);
  change("claude-opus-5-6", "high");
  await reaches("done");
  write("two");
  await answered(2);
  await uses("claude-opus-5-6", "high");

  const second = change("claude-sonnet-5-6", "low");
  await reaches("changing");
  write("during");
  await reaches("done");
  await answered(3);
  await uses("claude-sonnet-5-6", "low");
  const [file = ""] = written();
  assert.equal(written().length, 1);
  const { read } = createClaudeConversations(home);
  const { entries } = await read(folder, file.replace(".jsonl", ""), null);
  assert.equal(entries.filter((entry) => entry.kind === "received" && entry.text.includes("during")).length, 1);

  assert.equal(models.undo(second, randomUUID()).kind, "saved");
  await eventually("the undo", async () => (models.viewOf(1)?.change?.kind === "done" && models.viewOf(1)?.change?.id !== second ? true : null));
  write("four");
  await answered(4);
  await uses("claude-opus-5-6", "high");

  const same = await terminal();
  change(refusedModel, "low");
  const { change: refused } = await reaches("refused");
  assert.ok(refused?.kind === "refused" && refused.words?.includes("model"));
  assert.equal((await terminal())?.session.createdAtMilliseconds, same?.session.createdAtMilliseconds);
  write("five");
  await answered(5);
  await uses("claude-opus-5-6", "high");
  assert.deepEqual([written(), settings()], [[file], before]);
  assert.equal((await terminals.list()).filter(({ isLive }) => isLive).length, 1);
  assert.equal(await sessions.turnOff(1), "turnedOff");
});

test("real Claude Code: a change waits for the turn, can be cancelled, and stops a work only after the user accepted it", { skip, timeout: 120_000 }, async (context) => {
  const { sessions, background, works, terminal, startModels, startQueue, answers } = await claudeTeam(context);
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  background.start();
  const { models, change, reaches } = await startModels();
  const { write } = startQueue();
  const first = await eventually("the terminal", terminal);
  const isTheSame = async () => (await terminal())?.session.createdAtMilliseconds === first.session.createdAtMilliseconds;
  write("take 6 s");
  // hc says that the bot works a moment before the server confirms its first message, and until then a change is refused.
  await eventually("the turn", async () => {
    const now = models.viewOf(1)?.case;
    return now?.kind === "waits" && now.waitsFor === "turn" ? true : null;
  });
  const cancelled = change("claude-opus-5-6", "high");
  const { change: held } = await reaches("waiting");
  assert.equal(held?.kind === "waiting" && held.waitsFor, "turn");
  assert.equal(models.cancel(cancelled), "cancelled");
  await eventually("the answer", async () => (answers()[0] === "finished: made-up answer" ? true : null));
  await pause(3000);
  assert.ok(await isTheSame());

  write("in the background: sleep 90");
  await eventually("the work", async () => (JSON.stringify(works()) === '["Made-up sleep 90"]' ? true : null));
  await eventually("the answer", async () => (answers()[1] === "finished: made-up answer" ? true : null));
  change("claude-opus-5-6", "high");
  await pause(4000);
  const { change: waiting } = await reaches("waiting");
  assert.ok(waiting?.kind === "waiting" && waiting.waitsFor === "background" && (await isTheSame()));
  const view = background.viewOf(1, 1);
  change("claude-opus-5-6", "high", { kind: "stop", keys: view.kind === "known" ? view.keys : [] });
  await reaches("done");
  assert.ok(!(await isTheSame()));
  assert.deepEqual(works(), []);
  assert.equal(await sessions.turnOff(1), "turnedOff");
});
