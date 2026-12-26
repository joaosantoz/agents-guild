import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import { claudeTeam, eventually, pause, skip } from "./claude-team.ts";

async function withOldConversation(context: TestContext) {
  const place = await claudeTeam(context);
  const { agent, folder, terminals, entriesOf, pidOf, typeIn } = place;
  const conversation = randomUUID();
  const address = await terminals.open({ machine: null, name: "outside", directory: folder, labels: {}, command: agent.beginCommand(conversation) });
  const outside = await eventually("the program outside the app", async () => {
    const now = await terminals.read(address);
    return now?.status?.state === "idle" ? now : null;
  });
  // A key sent just after the start can be lost.
  await pause(1500);
  typeIn(outside, "the word is zebra");
  await eventually("its answer", async () => ((await entriesOf(conversation).catch(() => [])).some(({ kind }) => kind === "ended") ? true : null));
  await pause(500);
  const close = async () => {
    typeIn(outside, "/exit");
    await eventually("the program outside to end", async () => ((await terminals.read(address))?.isLive ? null : true));
  };
  return { ...place, conversation, outside: pidOf(outside), close };
}

const isWord = (entry: { readonly kind: string; readonly text?: string }) => entry.kind === "reply" && entry.text === "you said zebra";

test("real Claude Code: a conversation that began outside the app goes on in it, after a confirmation, and the bot knows what was said", { skip, timeout: 90_000 }, async (context) => {
  const { sessions, conversation, close, send, entriesOf, written, ready } = await withOldConversation(context);
  await close();
  const offered = await sessions.offerConversations(1);
  assert.deepEqual(offered.kind === "offered" && offered.list.conversations.map(({ id, lastMessage }) => [id, lastMessage?.author, lastMessage?.text]), [[conversation, "bot", "made-up answer"]]);
  assert.deepEqual(await sessions.turnOn(1, { conversation, isConfirmed: false }), { kind: "confirmationNeeded" });
  assert.deepEqual(await sessions.turnOn(1, { conversation, isConfirmed: true }), { kind: "turnedOn" });
  await ready();
  await pause(1500);
  assert.equal((await send("one", "which word?")).conversation, conversation);
  await eventually("the word of the old conversation", async () => ((await entriesOf(conversation)).some(isWord) ? true : null));
  assert.equal(written().length, 1);
});

test("real Claude Code: a conversation that is open in another terminal is refused, and nothing is written in it", { skip, timeout: 60_000 }, async (context) => {
  const { sessions, terminals, folder, conversation, outside, textOf, team } = await withOldConversation(context);
  const before = textOf(conversation);
  assert.deepEqual(await sessions.turnOn(1, { conversation, isConfirmed: true }), { kind: "conversationOpen", process: outside, folder });
  await pause(1000);
  assert.equal(textOf(conversation), before);
  assert.equal(team.sessions.lastConversation(1), null);
  assert.equal((await terminals.list()).filter(({ isLive }) => isLive).length, 1);
});

test("real Claude Code: a server that stopped after it saved the choice opens the conversation once", { skip, timeout: 90_000 }, async (context) => {
  const { sessions, terminals, conversation, close, team } = await withOldConversation(context);
  await close();
  team.sessions.begin(1, conversation, Date.now(), undefined, true);
  const looks = async () => {
    await sessions.look(1);
    return (await terminals.list()).filter(({ isLive }) => isLive);
  };
  const [opened] = await eventually("the terminal of the bot", async () => {
    const live = await looks();
    return live.length ? live : null;
  });
  assert.deepEqual(opened?.command.slice(1), ["--resume", conversation, "--allowedTools", `Read(/${team.botImagesFolder}/1/**)`]);
  for (let count = 0; count < 3; count += 1) {
    await pause(1000);
    assert.equal((await looks()).length, 1);
  }
});
