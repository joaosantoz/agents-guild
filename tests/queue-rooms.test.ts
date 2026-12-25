import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import test from "node:test";
import type { RoomMessagesAnswer } from "../contract/rooms.ts";
import { until } from "./sessions.ts";
import { rowsIn } from "./team-folders.ts";
import { request, serve, skip, states, teamOf } from "./queue-team.ts";

test("real hc: two bots that call each other with the room command stop at the limit, and the room says it", { skip }, async (context) => {
  const { server, path } = await teamOf(context, ["ant", "bay"]);
  const headers = { Authorization: `Bearer ${server.token}`, Origin: server.origin, "Content-Type": "application/json" };
  const at = async (place: string, body?: object) => (await fetch(`${server.origin}/api/${place}`, { headers, ...(body && { method: "POST", body: JSON.stringify(body) }) })).json();
  await at("rooms", { project: 1, name: "plans", members: [1, 2] });
  await at("rooms/1/messages", { id: request(1), text: "@ant call each other", bots: [1] });
  for (const turns of [1, 2, 3]) await until(() => states(path).filter((state) => state === "finished").length === turns);
  await new Promise((resolve) => setTimeout(resolve, 3000));
  assert.deepEqual(states(path), ["finished", "finished", "finished"]);
  const { messages } = (await at("rooms/1/messages")) as RoomMessagesAnswer;
  assert.deepEqual(messages.map(({ author, calls }) => [author.name, calls.map(({ name, kind }) => `${name}: ${kind}`)]), [[null, ["ant: call"]], ["ant", ["bay: call"]], ["bay", ["ant: call"]], ["ant", ["bay: over the limit"]]]);
});

test("real hc: a bot called in a room and in a thread answers each one in its place, also when the server stops in the middle", { skip }, async (context) => {
  const { session, folder, server, received, path } = await teamOf(context, ["ant"]);
  const headers = { Authorization: `Bearer ${server.token}`, Origin: server.origin, "Content-Type": "application/json" };
  const post = async (place: string, body: object) => (await fetch(`${server.origin}/api/${place}`, { method: "POST", headers, body: JSON.stringify(body) })).status;
  await post("rooms", { project: 1, name: "plans", members: [1] });
  assert.equal(await post("rooms/1/messages", { id: request(1), text: "nobody `@ant`", bots: [] }), 200);
  assert.equal(await post("rooms/messages/1/thread/messages", { id: request(2), text: "@ant wait here", bots: [1] }), 200);
  await until(() => states(path)[0] === "arrived");
  assert.equal(await post("rooms/1/messages", { id: request(3), text: "@ant in the room", bots: [1] }), 200);
  assert.equal(await server.stop("SIGTERM"), 0);
  writeFileSync(`${folder}/finish`, "");
  await serve(context, session);
  await until(() => states(path)[0] === "finished");
  await until(() => states(path).length === 2 && states(path)[1] === "finished");
  assert.deepEqual([received("ant", "@ant wait here"), received("ant", "@ant in the room")], [1, 1]);
  assert.deepEqual(rowsIn(path, "select room.first_message, message.text from message join room on room.id = message.room where message.id > 1 order by room.id, message.id"), [[null, "@ant in the room"], [null, "Done"], [1, "@ant wait here"], [1, "Done"]]);
});
