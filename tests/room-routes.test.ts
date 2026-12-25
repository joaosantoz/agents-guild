import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { ErrorAnswer } from "../contract/requests.ts";
import type { CallsChangedAnswer, ThreadMessagesAnswer } from "../contract/rooms.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { run } from "./running.ts";
import { fakeSession, until } from "./sessions.ts";
import { rowsIn, writeIn } from "./team-folders.ts";

type Call = readonly [address: string, body: object];

const id = "00000000-0000-4000-8000-000000000001";

async function roomServer(context: TestContext) {
  const session = fakeSession(context);
  const folder = join(session.folder, "team");
  const path = join(folder, "team.db");
  const { store, rooms, close } = await openTeam({ rules: deliveryRules, folder, now: () => 1 });
  store.createProject({ name: "one", cardPrefix: "ONE" });
  ["ant", "bay"].forEach((name) => {
    mkdirSync(join(session.folder, name));
    store.createBot({ project: 1, name, agent: "claude", folder: join(session.folder, name), description: "", reusesFolder: false }, 1);
  });
  rooms.createRoom({ project: 1, name: "plans", members: [1, 2] }, 1);
  await close();
  const start = async () => {
    const server = await run(context, session, { team: { folder } });
    const post = async (address: string, body: object = {}) => {
      const response = await fetch(`${server.origin}/api/rooms${address && `/${address}`}`, { method: "POST", headers: { Authorization: `Bearer ${server.token}`, Origin: server.origin, "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const text = await response.text();
      if (!text) return [response.status];
      const answer = JSON.parse(text) as Partial<CallsChangedAnswer>;
      return [response.status, answer.error?.code ?? answer, ...(answer.calls ? [answer.calls] : [])];
    };
    const get = async (address: string) => (await fetch(`${server.origin}/api/rooms/${address}`, { headers: { Authorization: `Bearer ${server.token}`, Origin: server.origin } })).json() as Promise<ThreadMessagesAnswer & Partial<ErrorAnswer>>;
    return { ...server, post, get };
  };
  return { start, rows: (sql: string) => rowsIn(path, sql), change: (sql: string) => writeIn(path, sql) };
}

test("a message is saved once, with its answer lost, two requests at the same time or the server started again", async (context) => {
  const { start, rows } = await roomServer(context);
  const first = await start();
  assert.deepEqual(await first.post("1/calls", { text: "SECRET @bay @ant" }), [200, { bots: [2, 1], absent: null }]);
  const message = { id, text: "SECRET @bay @ant", bots: [2, 1] };
  const saved = [200, { message: 1, bots: [2, 1] }];
  assert.deepEqual(await Promise.all([first.post("1/messages", message), first.post("1/messages", message)]), [saved, saved]);
  assert.equal(await first.stop("SIGTERM"), 0);
  const second = await start();
  assert.deepEqual(await second.post("1/messages", message), saved);
  assert.deepEqual([rows("select text from message"), rows("select bot, state from delivery")], [[["SECRET @bay @ant"]], [[2, "waiting"], [1, "waiting"]]]);
  assert.ok(!`${first.log()}${second.log()}`.includes("SECRET"));
});

test("the calls of a failed turn and over the limit are made once, with two requests at the same time or the server started again", async (context) => {
  const { start, rows, change } = await roomServer(context);
  change(`insert into message (project, author, author_bot, text, created_ms, room, depth) values (1, 'user', null, '@ant', 1, 1, 0), (1, 'bot', 1, '@bay', 1, 1, 3);
    insert into session (bot, opened_ms, ended_ms) values (1, 1, 2);
    insert into delivery (message, project, bot, room) values (1, 1, 1, 1);
    insert into mark (text, delivery, kind, sending_ms) values ('m', 1, 'message', 1);
    update delivery set state = 'failed', session = 1, mark = 'm', sending_ms = 1, ended_ms = 2, read_from = 0, read_to = 1, answer_depth = 1;
    insert into mention (message, bot, position, kind, carried_by) values (1, 1, 0, 'call', 1), (2, 2, 0, 'over the limit', null)`);
  const again: Call = ["deliveries/1/call-again", {}];
  const overLimit: Call = ["messages/2/call-over-limit", { bot: 2 }];
  const first = await start();
  for (const call of [again, overLimit]) {
    const answers = await Promise.all([first.post(...call), first.post(...call)]);
    assert.deepEqual(answers.toSorted((one, other) => JSON.stringify(one).localeCompare(JSON.stringify(other))), [[200, { kind: "alreadyCalled" }], [200, { kind: "called" }]]);
  }
  await first.stop("SIGTERM");
  const second = await start();
  assert.deepEqual([await second.post(...again), await second.post(...overLimit)], [[200, { kind: "alreadyCalled" }], [200, { kind: "alreadyCalled" }]]);
  assert.deepEqual(rows("select message, bot from delivery where state = 'waiting'"), [[1, 1], [2, 2]]);
});

test("a thread is opened, read and written by the number of its first message", async (context) => {
  const { start, rows } = await roomServer(context);
  const { post, get } = await start();
  await post("1/messages", { id, text: "nobody", bots: [] });
  const thread = "messages/1/thread";
  const [second, third] = [2, 3].map((number) => id.replace(/1$/, String(number)));
  assert.deepEqual([(await get(`${thread}/messages`)).messages, (await get(`${thread}/messages`)).first.text], [[], "nobody"]);
  assert.deepEqual(await post(`${thread}/calls`, { text: "@ant" }), [200, { bots: [1], absent: null }]);
  const message = { id: second, text: "@ant", bots: [1] };
  assert.deepEqual([await post(`${thread}/messages`, message), await post(`${thread}/messages`, message)], [[200, { message: 2, bots: [1] }], [200, { message: 2, bots: [1] }]]);
  assert.deepEqual((await get(`${thread}/messages`)).messages.map(({ text, calls }) => [text, calls.map(({ state }) => state)]), [["@ant", ["waiting"]]]);
  assert.deepEqual([(await get(`${thread}/messages?after=2`)).messages, (await get("1/messages")).messages.map(({ text }) => text)], [[], ["nobody"]]);
  const refused = [
    [`${thread}/messages`, { ...message, id: "x" }, "400 invalid_body"], [`${thread}/calls`, {}, "400 invalid_body"], [`${thread}/messages`, { ...message, id: third, text: " " }, "400 text_refused"], [`${thread}/messages`, { ...message, text: "other" }, "409 request_reused"],
    [`${thread}/messages`, { ...message, id: third, quoted: 9 }, "404 quote_not_found"], ["messages/2/thread/messages", { ...message, id: third }, "404 message_not_found"], ["messages/9/thread/calls", { text: "x" }, "404 message_not_found"], ["messages/x/thread/calls", { text: "x" }, "404 message_not_found"], ["2/messages", { ...message, id: third }, "404 room_not_found"], ["2/rename", { name: "x" }, "404 room_not_found"],
  ] as const;
  for (const [address, body, expected] of refused) assert.equal((await post(address, body)).slice(0, 2).join(" "), expected, address);
  assert.equal((await post(`${thread}/messages`, { ...message, id: third, bots: [] }))[1], "calls_changed");
  assert.deepEqual([(await get("messages/9/thread/messages")).error?.code, (await get(`${thread}/messages?after=x`)).error?.code, (await get("2/messages")).error?.code], ["message_not_found", "invalid_place", "room_not_found"]);
  assert.deepEqual(rows("select count(*) from room"), [[2]]);
});

test("a text with half of an emoji, which the database can't keep, is saved once too", async (context) => {
  const { start, rows } = await roomServer(context);
  const { post } = await start();
  const message = { id, text: "a \ud83d", bots: [] };
  const saved = [200, { message: 1, bots: [] }];
  assert.deepEqual([await post("1/messages", message), await post("1/messages", message)], [saved, saved]);
  assert.deepEqual(rows("select text from message"), [["a \ufffd"]]);
});

test("each refusal has its own code and saves nothing", async (context) => {
  const { start, rows, change } = await roomServer(context);
  const { post } = await start();
  const message = { id, text: "@ant", bots: [1] };
  const refused = { "400 invalid_body": [["1/calls", {}], ["1/messages", { ...message, id: "x" }], ["1/messages", { ...message, id: id.toUpperCase().replace("0", "A") }], ["1/messages", { ...message, text: 1 }], ["1/messages", { ...message, bots: ["1"] }], ["1/messages", { ...message, bots: undefined }], ["1/messages", { ...message, quoted: 0 }], ["1/messages", { ...message, quoted: "1" }], ["messages/1/call-over-limit", {}]], "400 text_refused": [["1/messages", { ...message, text: " " }], ["1/messages", { ...message, text: "a\u001b" }], ["1/messages", { ...message, text: "a".repeat(100_001) }]], "404 room_not_found": [["9/calls", { text: "x" }], ["x/calls", { text: "x" }], ["9/messages", message], ["01/messages", message]], "404 quote_not_found": [["1/messages", { ...message, quoted: 9 }]], "404 call_not_found": [["deliveries/9/call-again", {}], ["deliveries/x/call-again", {}], ["messages/9/call-over-limit", { bot: 1 }]] } as const;
  for (const [expected, requests] of Object.entries(refused)) {
    for (const [address, body] of requests) assert.equal((await post(address, body)).slice(0, 2).join(" "), expected, `${address} ${JSON.stringify(body).slice(0, 80)}`);
  }
  assert.deepEqual(await post("1/messages", { ...message, bots: [] }), [409, "calls_changed", { bots: [1], absent: null }]);
  assert.deepEqual(rows("select * from message"), []);
  assert.equal((await post("1/messages", message))[0], 200);
  assert.deepEqual(await post("1/messages", { ...message, text: "@bay", bots: [2] }), [409, "request_reused"]);
  assert.deepEqual(await post("deliveries/1/call-again"), [409, "turn_not_failed"]);
  change("insert into message (project, author, author_bot, text, created_ms, room, depth) values (1, 'bot', 1, '@bay', 1, 1, 3); insert into mention (message, bot, position, kind) values (2, 2, 0, 'over the limit'); delete from member where bot = 2");
  assert.deepEqual(await post("messages/2/call-over-limit", { bot: 2 }), [409, "not_member"]);
});

test("rooms and members change by the routes, an open page sees it at once, and each refusal has its own code", async (context) => {
  const { start } = await roomServer(context);
  const { post, get, states } = await start();
  const shown = () => states.at(-1)?.rooms?.map(({ name, members, lastMessage, openCalls }) => [name, members, lastMessage, openCalls.map(({ bot, state, reason }) => [bot, state, reason])]);
  assert.deepEqual(await post("", { project: 1, name: "ideas", members: [2] }), [201, { id: 2 }]);
  assert.deepEqual([await post("2/rename", { name: "new ideas" }), await post("2/members", { bot: 1 }), await post("2/members", { bot: 1 }), await post("2/members/2/remove")], [[204], [204], [204], [204]]);
  await post("2/messages", { id, text: "@ant", bots: [1] });
  await until(() => shown()?.[1]?.[2] === 1);
  assert.deepEqual(shown(), [["plans", [1, 2], 0, []], ["new ideas", [1], 1, [[1, "waiting", null]]]]);
  assert.deepEqual(states.at(-1)?.rooms?.map(({ turns }) => turns), [[], [{ bot: 1, message: 1, kind: "passed", because: "botOff" }]]);
  const { messages, hasMore } = await get("2/messages");
  assert.deepEqual([messages, hasMore], [[{ id: 1, atMilliseconds: messages[0]?.atMilliseconds, author: { kind: "user", name: null }, text: "@ant", quote: null, isContinuation: false, isLastContinuation: false, calls: [{ bot: 1, name: "ant", kind: "call", delivery: 1, state: "waiting", reason: null, detail: null }], leftWork: [], thread: null }], false]);
  assert.deepEqual([(await get("2/messages?after=1")).messages, (await get("2/messages?before=1")).messages, (await get("2/messages?before=2")).messages.length], [[], [], 1]);
  const codes = await Promise.all(["2/messages?after=1&before=2", "2/messages?after=x", "9/messages", "x/messages"].map(async (address) => (await get(address)).error?.code));
  assert.deepEqual(codes, ["two_places", "invalid_place", "room_not_found", "room_not_found"]);
  const refused = [
    ["", { project: 9, name: "x", members: [] }, "404 project_not_found"], ["", { project: 1, name: " ", members: [] }, "400 invalid_name"], ["", { project: 1, name: "plans", members: [] }, "409 name_taken"], ["", { project: 1, name: "x", members: [9] }, "404 bot_not_found"], ["", { project: 1, name: "x" }, "400 invalid_body"], ["", { project: "1", name: "x", members: [] }, "400 invalid_body"],
    ["2/rename", { name: "plans" }, "409 name_taken"], ["2/rename", { name: "" }, "400 invalid_name"], ["2/rename", {}, "400 invalid_body"], ["9/rename", { name: "x" }, "404 room_not_found"], ["2/members", { bot: 9 }, "404 bot_not_found"], ["2/members", {}, "400 invalid_body"], ["9/members", { bot: 1 }, "404 room_not_found"], ["2/members/2/remove", {}, "409 not_member"], ["2/members/x/remove", {}, "409 not_member"], ["9/remove", {}, "404 room_not_found"],
  ] as const;
  for (const [address, body, expected] of refused) assert.equal((await post(address, body)).join(" "), expected, `${address} ${JSON.stringify(body)}`);
  assert.deepEqual(await post("2/remove"), [204]);
  await until(() => shown()?.length === 1);
  assert.equal((await get("2/messages")).error?.code, "room_not_found");
});
