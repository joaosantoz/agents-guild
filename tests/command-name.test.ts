import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, globSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { text } from "node:stream/consumers";
import test, { type TestContext } from "node:test";
import { boardUsage } from "../server/command/board-words.ts";
import { resultUsage } from "../server/command/result-words.ts";
import { pullRequestUsage } from "../server/command/pull-request-words.ts";
import { startUsage } from "../server/command/start-words.ts";
import { teamUsage } from "../server/command/team-words.ts";
import { usageUsage } from "../server/command/usage-words.ts";
import { usage } from "../server/command/words.ts";
import { commandFileOf, inShell, oldCommandFileOf } from "../server/core/team/command-file.ts";
import { commandInstructions } from "../server/core/team/instructions.ts";
import { openCommandSocket, socketPathOf } from "../server/http/command.ts";
import { client, commandOf, nobody, runAs, sessions, start, teamIn } from "./command-team.ts";
import { temporaryFolder, writeIn } from "./team-folders.ts";

const refusing = { client, ...nobody, command: async () => ({ kind: "refused", reason: "x" }) as const, log: () => undefined };

const oldFile = (folder: string, extra: readonly string[] = [inShell(oldCommandFileOf(folder))]) => `#!/bin/sh\nexec ${[process.execPath, client, socketPathOf(folder), ...extra].map(inShell).join(" ")} "$@"\n`;

function write(folder: string, content: string): string {
  const path = oldCommandFileOf(folder);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, { mode: 0o700 });
  return path;
}

async function run(line: string, input = "") {
  const shell = spawn("/bin/sh", ["-c", line], { env: { PATH: "/usr/bin:/bin" } });
  shell.stdin.on("error", () => undefined);
  shell.stdin.end(input);
  const [output, errors, [code]] = await Promise.all([text(shell.stdout), text(shell.stderr), once(shell, "exit")]);
  return { code, output, errors };
}

async function openedOver(context: TestContext, folder: string) {
  const asked: number[] = [];
  const kinds: string[] = [];
  const socket = await openCommandSocket({
    ...refusing,
    folder,
    callerOf: async ([session = 0]) => ({ bot: 1, session, isDirect: true }),
    command: async (_caller, { kind }) => {
      kinds.push(kind);
      return { kind: "bots", bots: [] } as never;
    },
    permissions: { ask: (caller, _input, reply) => (void caller.then((found) => (asked.push(found?.session ?? 0), reply("allow"))), () => undefined) },
  });
  context.after(() => socket.close());
  return { asked, kinds };
}

test("in a folder from before, the old name sends nothing, ends with 1 and gives the whole path of the new one", async (context) => {
  for (const extra of [undefined, []]) {
    const folder = join(temporaryFolder(context), `a'"$x" %s`);
    const old = write(folder, oldFile(folder, extra));
    const { kinds } = await openedOver(context, folder);
    const errors = `The command team is now guild. This one did nothing. Run the same line with: ${commandOf(folder)}\n`;
    for (const words of ["", "bots", "message bay hello", "message bay < /dev/null", "permission x", "x permission", "board show 1"]) assert.deepEqual(await run(`${inShell(old)} ${words}`), { code: 1, output: "", errors }, words);
    assert.deepEqual(kinds, []);
    assert.equal(statSync(old).mode & 0o777, 0o700);
    assert.equal((await run(`${errors.split("with: ")[1]?.trim()} bots`)).code, 0);
    assert.deepEqual(kinds, ["bots"]);
  }
});

test("a terminal that was open during the update still asks for a permission with the old line, without a shell in the middle", async (context) => {
  const folder = join(temporaryFolder(context), "it's a team");
  const old = write(folder, oldFile(folder));
  const { asked } = await openedOver(context, folder);
  const hook = spawn("/bin/sh", ["-c", `exec ${inShell(old)} permission`], { stdio: ["pipe", "pipe", "inherit"] });
  hook.stdin.end("{}");
  assert.match(await text(hook.stdout), /"behavior":"allow"/);
  assert.deepEqual(asked, [hook.pid]);
});

test("each start writes the old name again for its present folder, and the previous version knows the file as its own", async (context) => {
  const folder = temporaryFolder(context);
  const old = write(folder, oldFile("/before"));
  await (await openCommandSocket({ ...refusing, folder })).close();
  const first = readFileSync(old, "utf8");
  assert.ok(first.startsWith("#!/bin/sh\nexec ") && first.includes(commandOf(folder)));
  writeFileSync(old, first.replaceAll(folder, "/moved"));
  await (await openCommandSocket({ ...refusing, folder })).close();
  assert.equal(readFileSync(old, "utf8"), first);
});

test("a new folder has only the new name, and a file that the app didn't write stays as it is", async (context) => {
  const empty = temporaryFolder(context);
  await (await openCommandSocket({ ...refusing, folder: empty })).close();
  assert.deepEqual(readdirSync(join(empty, "bin")), ["guild"]);
  for (const own of ["# mine", "#!/bin/sh\nexec mine \"$@\"\n", ""]) {
    const folder = temporaryFolder(context);
    const path = write(folder, own);
    await (await openCommandSocket({ ...refusing, folder })).close();
    assert.equal(readFileSync(path, "utf8"), own);
  }
  const closed = temporaryFolder(context);
  const unreadable = write(closed, oldFile(closed));
  chmodSync(unreadable, 0o100);
  await (await openCommandSocket({ ...refusing, folder: closed })).close();
  assert.equal(statSync(unreadable).mode & 0o777, 0o100);
  const folder = temporaryFolder(context);
  const target = join(folder, "mine");
  writeFileSync(target, oldFile(folder));
  mkdirSync(join(folder, "bin"));
  symlinkSync(target, oldCommandFileOf(folder));
  await (await openCommandSocket({ ...refusing, folder })).close();
  assert.ok(lstatSync(oldCommandFileOf(folder)).isSymbolicLink());
  assert.equal(readFileSync(target, "utf8"), oldFile(folder));
});

const values: Readonly<Record<string, string>> = { MINUTES: "30", NUMBER: "1", LINK: "https://git.example.com/app/pull/1", "BOT[,BOT...]": "bay,cod", COLUMN: "todo", BOT: "bay", CARD: "ONE-1", V: "1", VERSION: "1", C: "1", CLASS: "mage", COLOR: "red", RUN: "1", PRIORITY: "high", TYPE: "bug", MESSAGE: "1", NOTE: "1", ROOM: "plans", NAME: "bay", RESULT: "done", TIME: "2026-01-31", FOLDER: "/tmp", FILE: "/etc/hosts" };

// Each option alone in its place, and the first of the ones that exclude each other.
function filled(line: string): string {
  const words = line.replace(/\s+(?:#|\(shows).*$/, "").replaceAll("BOT[,BOT...]", "bay,cod");
  const chosen = words.replaceAll(/\[([^\]|]+)(?:\|[^\]]*)?\]/g, "$1").replaceAll(/(\S+ ?(?:"[^"]*"|[A-Z]+)?)\|\S+/g, "$1");
  return chosen.replaceAll(/"[^"]*"|\S+/g, (word) => values[word] ?? word);
}

const linesOf = (help: string) => help.split("\n").filter((line) => line.startsWith("  ")).map((line) => line.trim());
const helps = Object.entries({ general: usage, board: boardUsage, result: resultUsage, start: startUsage, "pull request": pullRequestUsage, team: teamUsage, usage: usageUsage }).map(([name, help]) => [name, linesOf(help)] as const);
// These only show another help.
const isRun = (line: string) => !/ (?:board|card|team) +\(/.test(line);

// Each line starts a program. With a few at once and a test for each help, a slow machine stays far from the limit of time.
const mostAtOnce = 3;

async function eachRuns(context: TestContext, linesFor: (folder: string) => readonly string[]): Promise<void> {
  const team = await teamIn(context);
  writeIn(team.path, sessions);
  team.programs.set("t1", { processId: process.pid, isLive: true, created: 10 });
  const waiting = linesFor(team.folder).filter(isRun).map(filled);
  const runNext = async (): Promise<void> => {
    const line = waiting.shift();
    if (line === undefined) return;
    const { code, errors } = await run(line);
    assert.ok(code === 0 || code === 1, `${line}\n${code} ${errors}`);
    return runNext();
  };
  await Promise.all(Array.from({ length: mostAtOnce }, runNext));
}

test("every line of each help is a command", () => {
  const lines = helps.flatMap(([, ofHelp]) => ofHelp);
  assert.ok(lines.length > 35 && helps.every(([, ofHelp]) => ofHelp.length > 0) && lines.every((line) => line.startsWith("guild ")), lines.join("\n"));
});

for (const [name, lines] of helps) {
  test(`each line of the ${name} help runs as it is written`, (context) => eachRuns(context, (folder) => lines.map((line) => line.replace("guild", () => commandOf(folder)))));
}

test("each line of the instructions of a new bot runs as it is written", (context) =>
  eachRuns(context, (folder) => {
    const lines = commandInstructions("ant", commandFileOf(folder)).split("\n").filter((line) => line.startsWith(commandOf(folder)));
    assert.equal(lines.length, 8);
    return lines;
  }));

const root = join(import.meta.dirname, "..");
const names = "message|bots|board|card|note|room|usage|permission";
const oldNames = new RegExp([
  String.raw`bin\\?/team\b(?!\.)`,
  String.raw`(?:^\s+|["'\`]|\brun:? )team (?:${names})\b`,
  String.raw`\bteam (?:${names}) (?:list|write|add|remove|show|create|edit|move|start|result|cancel)\b`,
  "`team` command|command \"team\"|whole path of `team`",
].join("|"));
const explained = [/oldCommandFileOf = /, /The command team is now guild/, /`bin\/team`/, /`bin\/team permission`/, /const guildCommand = /];

test("no text of the app, of the page or of the docs has the old name, except where it is explained", () => {
  const files = globSync(["server/**/*.ts", "contract/**/*.ts", "web/**/*.{ts,vue}", "development/**/*.ts", "docs/**/*.{md,mjs}", "README.md"], { cwd: root }).filter((file) => !file.includes("node_modules"));
  assert.ok(files.length > 200 && ["server/command/words.ts", "README.md", "docs/architecture.md"].every((file) => files.includes(file)));
  const found = files.flatMap((file) => readFileSync(join(root, file), "utf8").split("\n").filter((line) => oldNames.test(line) && !explained.some((known) => known.test(line))).map((line) => `${file}: ${line.trim()}`));
  assert.deepEqual(found, []);
  for (const line of ["`team room write` for this room", "run /t/bin/team message list", "  team board show CARD", "  team message list", "To write to one bot, run: team message NAME", "the `team` command", "team card result ONE-1"]) assert.match(line, oldNames);
  for (const line of ["The server of the team didn't answer", "the bots of a team", "a team note", "/team/team.db"]) assert.doesNotMatch(line, oldNames);
});

test("the help names the command by its path, and never by the old name", async (context) => {
  const team = await teamIn(context);
  for (const words of [[], ["board"], ["card"], ["usage", "--help"], ["team"]]) {
    const { code, errors } = await runAs(team, "t1", words);
    assert.equal(code, 2);
    assert.ok(errors.startsWith(`Here, guild is ${commandOf(team.folder)}\nUsage:\n  guild `));
  }
  assert.equal((await start(team.folder, ["bots"]).result).code, 1);
});
