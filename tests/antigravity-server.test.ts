import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import test, { type TestContext } from "node:test";
import type { ConversationAnswer } from "../contract/conversation.ts";
import type { BotView } from "../contract/team.ts";
import { commandFileOf } from "../server/core/team/command-file.ts";
import { madeUpService } from "./fakes/antigravity-api.ts";
import { run } from "./running.ts";
import { privateSession, realHc } from "./sessions.ts";
import { rowsIn } from "./team-folders.ts";

function realAntigravity(): string | null {
  try {
    return realpathSync(execFileSync("/bin/sh", ["-c", "command -v agy"], { encoding: "utf8" }).trim());
  } catch {
    return null;
  }
}

const hc = realHc();
const program = realAntigravity();
const skip = (process.platform !== "darwin" && "it needs the sandbox of macOS") || (hc === null && "hc isn't installed") || (program === null && "Antigravity isn't installed");
const pause = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function eventually<Value>(what: string | (() => string), look: () => Value | null | undefined | false): Promise<Value> {
  const limit = Date.now() + 20_000;
  while (Date.now() < limit) {
    const value = look();
    if (value) return value;
    await pause(50);
  }
  throw new Error(`waited too long for ${typeof what === "string" ? what : what()}`);
}

// The account and the keychain of the user can't be read, and only this computer answers.
const limits = `(version 1)
(allow default)
(deny network-outbound (remote ip "*:*"))
(allow network-outbound (remote ip "localhost:*"))
(deny process-exec (literal "/usr/bin/open") (literal "/usr/bin/osascript") (literal "/usr/bin/security"))
(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd.xpc") (global-name "com.apple.lsd.open"))
(deny file-read* file-write* (subpath "${homedir()}/.gemini") (subpath "${homedir()}/Library/Keychains"))
`;

async function mapleAndBiscuit(context: TestContext) {
  const session = privateSession(context, hc ?? "");
  const { folder } = session;
  const team = `${folder}/team`;
  const teamCommand = commandFileOf(team);
  const service = await madeUpService(context, teamCommand);
  const data = `${folder}/home/.gemini/antigravity-cli`;
  const bots = ["maple", "biscuit"].map((name) => `${folder}/${name}`);
  [...bots, `${folder}/bin`, `${data}/cache`].forEach((path) => mkdirSync(path, { recursive: true }));
  writeFileSync(`${data}/settings.json`, JSON.stringify({ modelProvider: "gemini", enableTelemetry: false, trustedWorkspaces: bots }));
  writeFileSync(`${data}/cache/onboarding.json`, JSON.stringify({ consumerOnboardingComplete: true, enterpriseOnboardingComplete: false, onboardingComplete: true }));
  writeFileSync(`${folder}/limits.sb`, limits);
  const agy = `${folder}/bin/agy`;
  writeFileSync(agy, `#!/bin/sh\nexport GEMINI_API_KEY=made-up GOOGLE_GEMINI_BASE_URL=${service}\nexec /usr/bin/sandbox-exec -f ${folder}/limits.sb '${program}' "$@"\n`, { mode: 0o755 });
  // With the file "hold", a send reaches the terminal and its answer never reaches the server.
  const slowHc = `${folder}/slow-hc`;
  writeFileSync(slowHc, `#!/bin/sh\nif [ "$1" = send ] && [ -e ${folder}/hold ]; then\n  '${hc}' "$@" > /dev/null\n  : > ${folder}/sent\n  while [ -e ${folder}/hold ]; do sleep 0.1; done\n  exit 1\nfi\nexec '${hc}' "$@"\n`);
  chmodSync(slowHc, 0o700);

  const start = async () => {
    const server = await run(context, session, { hc: slowHc, team: { folder: team }, agents: { antigravity: [agy] } });
    const headers = { Authorization: `Bearer ${server.token}`, Origin: server.origin, "Content-Type": "application/json" };
    const post = async (to: string, body: object = {}) => {
      const answer = await fetch(`${server.origin}/api/team/${to}`, { method: "POST", headers, body: JSON.stringify(body) });
      assert.ok(answer.ok, `${to}: ${answer.status}`);
    };
    const bot = (id: number): BotView | null => {
      const state = server.states.at(-1)?.team;
      return (state?.kind === "ready" && state.bots.find((one) => one.id === id)) || null;
    };
    const isReady = (id: number) => eventually(() => `the bot ${id} to be ready, and not ${JSON.stringify(bot(id)?.state)}, and the server wrote: ${server.log()}`, () => bot(id)?.state.kind === "ready");
    const write = (text: string, to = 1) => post("messages", { request: randomUUID(), project: 1, to: [to], text });
    const conversation = async (id = 1) => ((await (await fetch(`${server.origin}/api/team/bots/${id}/conversation`, { headers })).json()) as ConversationAnswer).entries;
    return { ...server, post, bot, isReady, write, conversation };
  };
  const screenOf = (address: string) => String((JSON.parse(session.run("read", "--json", "--lines", "0", "--", address)) as { readonly text?: string }).text);
  const states = () => rowsIn(`${team}/team.db`, "select state from delivery order by id").flat();
  const reach = (...wanted: readonly string[]) => eventually(() => `the deliveries ${wanted.join(", ")}, and not ${states().join(", ")}, with this screen:\n${screenOf("t1")}`, () => states().join() === wanted.join());
  const first = await start();
  await first.post("projects", { name: "one", cardPrefix: "ONE" });
  for (const [index, name] of ["maple", "biscuit"].entries()) {
    await first.post("bots", { project: 1, name, agent: "antigravity", folder: `${folder}/${name}`, description: "", reusesFolder: false });
    await first.post(`bots/${index + 1}/start`);
    await first.isReady(index + 1);
  }
  const keys = (bot: BotView | null, ...pressed: readonly string[]) => session.run("keys", "--json", bot?.address ?? "", ...pressed);
  return { folder, session, first, start, states, reach, keys, screenOf };
}

const textsOf = (entries: ConversationAnswer["entries"], kind: string) => entries.flatMap((entry) => (entry.kind === kind && "text" in entry ? [entry.text] : []));

test("real Antigravity: a message arrives once when the server is killed in the middle, and the conversation returns", { skip, timeout: 120_000 }, async (context) => {
  const { folder, first, start, reach } = await mapleAndBiscuit(context);
  await first.write("one");
  await reach("finished");
  writeFileSync(`${folder}/hold`, "");
  await first.write("two");
  await eventually("the text to be typed", () => existsSync(`${folder}/sent`));
  first.child.kill("SIGKILL");
  await eventually("the server to end", () => first.child.signalCode !== null);
  rmSync(`${folder}/hold`);
  const second = await start();
  await reach("finished", "finished");
  await second.write("three");
  await reach("finished", "finished", "finished");
  const entries = await second.conversation();
  assert.deepEqual([textsOf(entries, "message"), textsOf(entries, "reply")], [["one", "two", "three"], ["made-up answer", "made-up answer", "made-up answer"]]);

  await second.post("bots/1/stop");
  await eventually("the bot to be off", () => second.bot(1)?.state.kind === "off");
  await second.post("bots/1/start");
  await second.isReady(1);
  await second.write("four");
  await reach("finished", "finished", "finished", "finished");
  assert.deepEqual(textsOf(await second.conversation(), "message"), ["one", "two", "three", "four"]);
});

test("real Antigravity: a bot writes to another one with the command of the team", { skip, timeout: 90_000 }, async (context) => {
  const { first, reach, keys } = await mapleAndBiscuit(context);
  await first.write("write to biscuit");
  // Antigravity asks before it runs the command, and the user answers in the terminal.
  await eventually("the question", () => first.bot(1)?.state.kind === "asking");
  await pause(500);
  keys(first.bot(1), "enter");
  await reach("finished", "finished");
  assert.deepEqual(textsOf(await first.conversation(2), "message"), ["hello from maple"]);
});

test("real Antigravity: nothing is typed while a menu is open or the box has text, and the message goes out once after it", { skip, timeout: 120_000 }, async (context) => {
  const { session, first, states, reach, keys, screenOf } = await mapleAndBiscuit(context);
  await first.write("one");
  await reach("finished");
  const address = first.bot(1)?.address ?? "";
  session.run("send", "--json", "--", address, "/model");
  await eventually("the menu", () => screenOf(address).includes("enter Select"));
  await first.write("two");
  await eventually("the reason", () => first.bot(1)?.state.kind === "asking");
  await pause(6000);
  assert.deepEqual(states(), ["finished", "waiting"]);
  keys(first.bot(1), "esc");
  await reach("finished", "finished");

  keys(first.bot(1), ..."draft");
  await eventually("the draft", () => screenOf(address).includes("> draft"));
  await first.write("three");
  await eventually("the reason again", () => first.bot(1)?.state.kind === "asking");
  await pause(6000);
  assert.deepEqual(states(), ["finished", "finished", "waiting"]);
  keys(first.bot(1), ...Array.from("draft", () => "backspace"));
  await reach("finished", "finished", "finished");
  assert.deepEqual(textsOf(await first.conversation(), "message"), ["one", "two", "three"]);
});
