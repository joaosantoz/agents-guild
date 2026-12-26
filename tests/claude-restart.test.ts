import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import test from "node:test";
import { createMessages } from "../server/core/messages/messages.ts";
import { formatAddress } from "../server/core/ports/address.ts";
import { claudeTeam, eventually, pause, skip } from "./claude-team.ts";
import { endProcess } from "./processes.ts";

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
  endProcess(pidOf(before), "SIGKILL");
  const after = await eventually("another terminal", async () => {
    await sessions.look(1);
    const now = await terminal();
    return now?.isLive && now.session.createdAtMilliseconds !== before.session.createdAtMilliseconds ? now : null;
  });
  assert.deepEqual(after.command.slice(1), ["--resume", second.conversation, "--allowedTools", `Read(/${team.botImagesFolder}/1/**)`]);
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
