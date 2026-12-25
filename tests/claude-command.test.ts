import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import test from "node:test";
import { commandPartOf, commandTextOf } from "../server/core/team/command-text.ts";
import { commandInstructions } from "../server/core/team/instructions.ts";
import { claudeTeam, eventually, pause, skip } from "./claude-team.ts";

test("real Claude Code: a bot whose AGENTS.md has the old name of the command writes with the new one, in a conversation that had the old one, after a summary, a restart and in a new one", { skip, timeout: 120_000 }, async (context) => {
  const { sessions, home, folder, send, type, ready, startQueue, written, answers } = await claudeTeam(context, (place) => `${place}/my team/bin/guild`);
  const path = `${home}/my team/bin/guild`;
  const oldPath = `${home}/my team/bin/team`;
  mkdirSync(`${home}/my team/bin`, { recursive: true });
  writeFileSync(path, `#!/bin/sh\necho "$@" >> "$0.ran"\n`, { mode: 0o755 });
  const [file, own] = [`${folder}/AGENTS.md`, `# ant\n\nMy own rules.\n\n${commandInstructions("ant", oldPath)}`];
  const ran = () => (existsSync(`${path}.ran`) ? readFileSync(`${path}.ran`, "utf8").trim().split("\n") : []);
  const reopen = async () => {
    assert.equal(await sessions.turnOff(1), "turnedOff");
    assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
    await ready();
  };
  // With the path in its file, the bot opens as it did before the app gave the text. Its conversation then has the old name of the command, as its file does.
  writeFileSync(file, `${own}${path}`);
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  await send("before", `${commandPartOf(commandTextOf("ant", oldPath))}hello`);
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
