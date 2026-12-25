import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import test from "node:test";
import { claudeTeam, eventually, pause, skip } from "./claude-team.ts";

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
