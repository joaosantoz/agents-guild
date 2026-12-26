import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import test from "node:test";
import type { ConversationAnswer } from "../contract/conversation.ts";
import { request, skip, states, teamOf } from "./queue-team.ts";
import { until } from "./sessions.ts";

const messagesIn = ({ entries }: ConversationAnswer) => entries.flatMap((entry) => (entry.kind === "message" ? [[entry.author.kind === "bot" ? entry.author.name : entry.author.kind, entry.text]] : []));
const sentIn = ({ entries }: ConversationAnswer) => entries.flatMap((entry) => (entry.kind === "sent" ? [[entry.text, entry.to.map(({ name, state }) => `${name} ${state}`).join()]] : []));

test("real hc: a message that a bot sends while the other works is read once, after its turn, with its author, and is once in the conversation of who sent it", { skip }, async (context) => {
  const { folder, server, path } = await teamOf(context, ["ant", "bay"]);
  const read = async (after: string | null, bot = 2): Promise<ConversationAnswer> => {
    const position = after === null ? "" : `?after=${encodeURIComponent(after)}`;
    const response = await fetch(`${server.origin}/api/team/bots/${bot}/conversation${position}`, { headers: { Authorization: `Bearer ${server.token}` } });
    assert.equal(response.status, 200);
    return (await response.json()) as ConversationAnswer;
  };

  await server.post("messages", { request: request(1), project: 1, to: [2], text: "wait here" });
  await until(() => states(path)[0] === "arrived");
  const before = await read(null);
  assert.deepEqual(messagesIn(before), [["user", "wait here"]]);
  await server.post("messages", { request: request(2), project: 1, to: [1], text: "tell bay" });
  await until(() => states(path).length === 3 && states(path)[1] === "finished");
  assert.equal(states(path)[2], "waiting");
  assert.deepEqual(messagesIn(await read(before.newer)), []);
  const sender = await read(null, 1);
  assert.deepEqual(sentIn(sender), [["from ant", "bay waiting"]]);
  writeFileSync(`${folder}/finish`, "");
  await until(() => states(path).every((state) => state === "finished"));
  assert.deepEqual(messagesIn(await read(before.newer)), [["ant", "from ant"]]);
  assert.deepEqual(messagesIn(await read(null)), [["user", "wait here"], ["ant", "from ant"]]);
  assert.deepEqual(sentIn(await read(null, 1)), [["from ant", "bay finished"]]);
  assert.deepEqual(sentIn(await read(sender.newer, 1)), []);
  assert.deepEqual(sentIn(await read(null)), []);
});
