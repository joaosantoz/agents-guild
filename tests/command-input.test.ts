import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { text } from "node:stream/consumers";
import test, { type TestContext } from "node:test";
import { boardUsage } from "../server/command/board-words.ts";
import { fieldsFromInput, inputRule } from "../server/command/input.ts";
import { resultUsage } from "../server/command/result-words.ts";
import { teamUsage } from "../server/command/team-words.ts";
import { actionOf, usage } from "../server/command/words.ts";
import { socketPathOf } from "../server/http/command.ts";
import { runAs, teamIn } from "./command-team.ts";

const values: Readonly<Record<string, string>> = { MINUTES: "30", NUMBER: "1", COLUMN: "todo", RUN: "1", V: "1", VERSION: "1", NOTE: "1", MESSAGE: "1", PRIORITY: "low", TYPE: "bug", RESULT: "done" };

// Each line of the help once for each of its texts, with only that text as "-".
function withEachText(line: string): readonly (readonly string[])[] {
  const chosen = line.replaceAll("[,BOT...]", "").replaceAll(/\[([^\]|]+)(?:\|[^\]]*)?\]/g, "$1").replaceAll(/(--\S+ (?:"[^"]*"|[A-Z]+))\|\S+/g, "$1");
  const words = [...chosen.matchAll(/"[^"]*"|\S+/g)].map(([word]) => word).slice(1);
  return words.flatMap((asked, place) => (asked.startsWith('"') ? [words.map((word) => (word.startsWith('"') ? "x" : (values[word] ?? word))).with(place, "-")] : []));
}

test("every text in the help of every command is read from the file when it is only -", () => {
  const lines = [usage, boardUsage, resultUsage, teamUsage].flatMap((help) => help.split("\n").filter((line) => line.startsWith("  guild ")));
  const commands = lines.flatMap((line) => withEachText(line.trim().replace(/\s+\(shows.*$/, "")));
  assert.ok(commands.length > 30, String(commands.length));
  for (const words of commands) {
    const action = actionOf(words);
    assert.ok(action, words.join(" "));
    assert.equal(fieldsFromInput(action).length, 1, words.join(" "));
  }
  for (const help of [usage, boardUsage, resultUsage, teamUsage]) assert.equal(help.split(inputRule).length, 2);
});

async function listening(context: TestContext) {
  const team = await teamIn(context);
  await team.socket.close();
  const sent: Record<string, unknown>[] = [];
  const server = createServer(async (request, response) => {
    sent.push(JSON.parse(await text(request)).action);
    response.end(JSON.stringify({ kind: "refused", reason: "No." }));
  }).listen(socketPathOf(team.folder));
  context.after(() => server.close());
  await once(server, "listening");
  return { sent, run: (words: readonly string[], input?: string) => runAs(team, "t1", words, input) };
}

test("a description, the reason of a stop or of a model, a title and a name send the file, and nothing without one", async (context) => {
  const { sent, run } = await listening(context);
  const commands: readonly (readonly [readonly string[], (action: Record<string, unknown>) => unknown, string])[] = [
    [["team", "describe", "bay", "--version", "1", "-"], ({ description }) => description, "The text"],
    [["stop", "bay", "--reason", "-"], ({ reason }) => reason, "The text\n"],
    [["model", "bay", "--model", "m", "--effort", "low", "--reason", "-"], ({ reason }) => reason, "The text\n"],
    [["board", "create", "--title", "-"], ({ title }) => title, "The text"],
    [["team", "category", "create", "-", "--version", "1"], ({ change }) => change, { kind: "create", name: "The text" } as never],
  ];
  for (const [words, valueIn, expected] of commands) {
    const { code, errors } = await run(words, "");
    assert.equal(code, 2, words.join(" "));
    assert.match(errors, /^There was no text in the file\. Nothing was sent\.\n/);
    assert.equal(sent.length, 0);
    assert.deepEqual(await run(words, "The text\n"), { code: 1, output: "", errors: "No.\n" });
    assert.deepEqual(valueIn(sent.pop() ?? {}), expected, words.join(" "));
  }
  assert.equal((await run(["board", "create", "--title", "-", "--details", "-"], "The text")).code, 2, "one file isn't two texts");
  for (const [option, field] of [["--details", "details"], ["--done-when", "doneWhen"]] as const) {
    assert.equal((await run(["board", "edit", "1", "--version", "1", option, "-"], "")).code, 1, "an empty file empties it");
    assert.equal(sent.pop()?.[field], "");
  }
  assert.equal((await run(["stop", "bay", "--reason", "- one"], "the file")).code, 1);
  assert.deepEqual(sent.map(({ reason }) => reason), ["- one"]);
});
