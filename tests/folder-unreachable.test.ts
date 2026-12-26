import assert from "node:assert/strict";
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { world } from "./team-world.ts";

const isRoot = process.getuid?.() === 0;

// Takes the permissions of a folder away, and gives them back before the test world removes its files.
async function shut(folder: string, work: () => Promise<void>): Promise<void> {
  chmodSync(folder, 0);
  try {
    await work();
  } finally {
    chmodSync(folder, 0o700);
  }
}

test("a folder that can't be reached is refused for a new bot and a change of folder, and nothing is saved", { skip: isRoot }, async (context) => {
  const { folder, open } = await world(context);
  const { team } = await open();
  mkdirSync(join(folder, "shut", "in"), { recursive: true });
  symlinkSync(join(folder, "loop"), join(folder, "loop"));
  writeFileSync(join(folder, "file"), "");
  symlinkSync(join(folder, "file", "in"), join(folder, "through"));
  const before = team.store.bots(1);
  await shut(join(folder, "shut"), async () => {
    for (const place of ["shut/in", "loop", "x".repeat(300), "file", "file/in", "through"].map((name) => join(folder, name))) {
      const created = team.store.createBot({ project: 1, name: "cat", agent: "claude", folder: place, description: "", reusesFolder: false }, 5);
      assert.deepEqual(created, { kind: "folderNotFound" }, place.slice(-10));
      assert.equal(team.botFolders.look({ bot: 1, folder: place, reusesFolder: false }).kind, "folderNotFound", place.slice(-10));
    }
  });
  assert.deepEqual(team.store.bots(1), before);
});

test("a bot whose folder can't be reached isn't opened, and goes on in its conversation when it can", { skip: isRoot }, async (context) => {
  const { folder, terminals, files, start } = await world(context);
  const sessions = await start();
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  files.add(`${join(folder, "ant")} conversation-1`);
  assert.equal(await sessions.turnOff(1), "turnedOff");
  await shut(folder, async () => assert.deepEqual(await sessions.turnOn(1), { kind: "folderMissing" }));
  assert.equal(terminals.opened.length, 1);
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  assert.ok(terminals.opened.at(-1)?.command.includes("conversation-1"));
});
