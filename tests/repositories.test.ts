import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { createRepository } from "./repositories.ts";
import { temporaryFolder } from "./team-folders.ts";

test("a commit of the tests leaves no git in the background", (context) => {
  const folder = temporaryFolder(context);
  const trace = join(folder, "trace");
  createRepository(folder, { GIT_TRACE2_EVENT: trace });
  const started = readFileSync(trace, "utf8").trim().split("\n").flatMap((line) => {
    const { event, argv } = JSON.parse(line);
    return event === "start" ? [argv.slice(1).filter((word: string) => !word.startsWith("-") && !word.includes("=")).join(" ")] : [];
  });
  assert.deepEqual(started, ["init", "add file", "commit"]);
});
