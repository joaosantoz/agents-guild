import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import test from "node:test";
import { rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";

const holder = `
  const { DatabaseSync } = require("node:sqlite");
  const database = new DatabaseSync(process.argv[1]);
  database.exec("begin immediate; insert into example values ('server')");
  process.stdout.write("held");
  setTimeout(() => database.exec("commit"), 300);
`;

test("a write of a test waits while another process is writing in the same database", async (context) => {
  const path = join(temporaryFolder(context), "team.db");
  writeIn(path, "create table example (writer text)");
  const server = spawn(process.execPath, ["-e", holder, path], { stdio: ["ignore", "pipe", "inherit"] });
  const ended = once(server, "exit");
  await once(server.stdout, "data");
  writeIn(path, "insert into example values ('test')");
  assert.deepEqual(rowsIn(path, "select writer from example order by rowid"), [["server"], ["test"]]);
  assert.deepEqual(await ended, [0, null]);
});
