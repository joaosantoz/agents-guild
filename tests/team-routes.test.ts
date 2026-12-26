import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, realpathSync } from "node:fs";
import test, { type TestContext } from "node:test";
import type { ConversationAnswer } from "../contract/conversation.ts";
import type { OldConversationsAnswer } from "../contract/old-conversations.ts";
import type { NewBotAnswer, TeamView } from "../contract/team.ts";
import type { UsageView } from "../contract/usage.ts";
import type { ErrorAnswer } from "../contract/requests.ts";
import { noLook, noModel, noPermissions, noQuestions } from "./models.ts";
import { png, webp } from "./pictures.ts";
import { run } from "./running.ts";
import { writeIn } from "./team-folders.ts";
import { fakeSession, privateSession, realHc, type Session, until } from "./sessions.ts";

const hc = realHc();
const line = (uuid: string, content: string) => `${JSON.stringify({ type: "user", uuid, timestamp: "2026-01-01T00:00:00.000Z", message: { role: "user", content } })}\n`;
const starts: readonly { readonly name: string; readonly skip: string | false; readonly start: (context: TestContext) => Session }[] = [
  { name: "false hc", skip: false, start: fakeSession },
  { name: "real hc", skip: hc === null && "hc isn't installed", start: (context) => privateSession(context, hc ?? "") },
];

function withHome(session: Session): Session {
  mkdirSync(`${session.folder}/home`, { recursive: true });
  return { ...session, options: { ...session.options, environment: { ...session.options.environment, HOME: `${session.folder}/home` } } };
}

async function teamServer(context: TestContext, started: Session, others: Readonly<Record<string, string>> = {}) {
  const session = withHome(started);
  const { folder } = session;
  ["ant", "bay", "bin"].forEach((name) => mkdirSync(`${folder}/${name}`));
  writeFileSync(`${folder}/bin/claude`, `#!/bin/sh\nprintf '\\033]7501;state=idle:app=claude-code\\033\\\\'\nexec sleep 60\n`);
  chmodSync(`${folder}/bin/claude`, 0o700);
  const server = await run(context, session, { team: { folder: `${folder}/team`, user: "zoe" }, agents: { droid: [`${folder}/droid`], "claude-small": [`${folder}/bin/claude`, "--model", "small"], ...Object.fromEntries(Object.entries(others).map(([name, program]) => [name, [`${folder}/bin/${program}`]])) } });
  const headers = { Authorization: `Bearer ${server.token}`, Origin: server.origin, "Content-Type": "application/json" };
  const get = async (path: string) => (await fetch(`${server.origin}${path}`, { headers })).json();
  const post = async (path: string, body: object = {}) => {
    const response = await fetch(`${server.origin}/api/team/${path}`, { method: "POST", headers, body: JSON.stringify(body) });
    const text = await response.text();
    const answer: Partial<ErrorAnswer> & { readonly id?: number; readonly instructions?: NewBotAnswer["instructions"]; readonly isRemoved?: boolean } = text ? JSON.parse(text) : {};
    return { status: response.status, code: answer.error?.code, address: answer.error?.address, answer };
  };
  const team = (): TeamView => {
    const state = server.states.at(-1)?.team;
    return state?.kind === "ready" ? state : assert.fail("the page has no team");
  };
  const bot = (name: string, changes: object = {}) => ({ project: 1, name, agent: "claude-small", folder: `${folder}/${name}`, description: "", reusesFolder: false, ...changes });
  await until(() => server.states.at(-1)?.terminals === "connected");
  assert.deepEqual((await post("projects", { name: "one", cardPrefix: "ONE" })).answer, { id: 1 });
  return { ...server, session, folder, get, post, team, bot };
}

starts.forEach(({ name, skip, start }) => {
  test(`${name}: a bot is created, turned on, turned off and removed`, { skip }, async (context) => {
    const { session, folder, post, team, bot, log } = await teamServer(context, start(context));
    assert.deepEqual((await post("bots", bot("ant", { description: "SECRET", class: "druid", color: "chalk" }))).answer, { id: 1, instructions: "written" });
    assert.match(readFileSync(`${folder}/ant/AGENTS.md`, "utf8"), /ant/);
    assert.doesNotMatch(readFileSync(`${folder}/ant/AGENTS.md`, "utf8"), /druid|chalk/);
    assert.equal((await post("bots/1/start")).status, 202);
    const { address } = JSON.parse(session.run("get", "--json", "t1"));
    const listed = () => team().bots[0];
    await until(() => listed()?.address === address);
    const { state, ...view } = listed() ?? assert.fail();
    assert.deepEqual(view, { id: 1, project: 1, name: "ant", agent: "claude-small", folder: `${folder}/ant`, description: "SECRET", descriptionVersion: 1, duringWork: { isClosed: false }, descriptionChange: null, lookChange: null, lead: { version: 1, bot: null, removed: null }, leadChange: null, look: { version: 1, class: "druid", color: "chalk" }, images: "seen", files: "seen", address: "t1", background: { kind: "known", total: 0, works: [], keys: [] }, model: view.model, turn: view.turn, lastMessage: null, unseenAnswer: null, permissions: noPermissions, questions: noQuestions, canChooseConversation: true, command: { kind: "inInstructions" }, oldTerminal: null });
    assert.deepEqual({ ...view.model, case: noModel.case }, noModel);
    assert.ok(["starting", "ready"].includes(state.kind));
    assert.deepEqual(JSON.parse(session.run("get", "--json", "t1")).argv.slice(0, 4), [`${folder}/bin/claude`, "--model", "small", "--session-id"]);
    assert.equal((await post("bots/1/start")).status, 204);

    assert.equal((await post("bots/1/stop")).status, 202);
    assert.equal(JSON.parse(session.run("get", "--json", "t1")).state, "finished");
    await until(() => listed()?.state.kind === "off");
    assert.deepEqual(listed()?.state, { kind: "off", reason: null });
    assert.deepEqual((await post("bots/1/remove")).answer, { isRemoved: true });
    await until(() => team().bots.length === 0);
    assert.deepEqual(await post("bots/1/start").then(({ status, code }) => [status, code]), [404, "bot_not_found"]);
    assert.ok(!log().includes("SECRET") && !log().includes(folder));
  });
});

test("real hc: a new bot has the command of the team in its AGENTS.md, and the command answers in its terminal", { skip: hc === null && "hc isn't installed" }, async (context) => {
  const session = privateSession(context, hc ?? "");
  const { folder, post, bot, log } = await teamServer(context, session);
  const result = `${folder}/ant/result`;
  writeFileSync(`${folder}/bin/claude`, `#!/bin/sh\nwhile [ ! -e go ]; do sleep 0.05; done\nsed -n 's/ bots  *#.*/ bots/p' AGENTS.md > command.sh\nsh command.sh > answer 2>&1\necho $? >> answer\nmv answer result\nexec sleep 60\n`);
  await post("bots", bot("ant"));
  await post("bots", bot("bay", { description: "reads the code" }));
  const instructions = readFileSync(`${folder}/ant/AGENTS.md`, "utf8");
  assert.ok(instructions.startsWith("# ant\n") && instructions.includes(`'${folder}/team/bin/guild' message NAME`));
  assert.equal((await post("bots/1/start")).status, 202);
  writeFileSync(`${folder}/ant/go`, "");
  await until(() => existsSync(result));
  const answer = readFileSync(result, "utf8");
  assert.match(answer, /bay[\s\S]*reads the code[\s\S]*\n0\n$/, `${answer}${log()}`);
});

test("the conversation of a bot comes from its file, by the number of the bot, and stays out of the log", async (context) => {
  const { session, folder, get, post, bot, log } = await teamServer(context, fakeSession(context));
  await post("bots", bot("ant"));
  assert.deepEqual(await get("/api/team/bots/1/conversation"), { entries: [], failedCalls: [], older: null, newer: null, hasNewer: false, startsAgain: false });
  await post("bots/1/start");
  const { argv } = JSON.parse(session.run("get", "--json", "t1"));
  const conversation = argv[argv.indexOf("--session-id") + 1];
  const place = `${folder}/home/.claude/projects/${`${folder}/ant`.replace(/[^a-zA-Z0-9]/g, "-")}`;
  mkdirSync(place, { recursive: true });
  writeFileSync(`${place}/${conversation}.jsonl`, line("a", "SECRET"));
  const first = (await get("/api/team/bots/1/conversation")) as ConversationAnswer;
  assert.deepEqual(first.entries, [{ kind: "typed", id: "a", atMilliseconds: Date.parse("2026-01-01"), text: "SECRET", cutFrom: null }]);
  appendFileSync(`${place}/${conversation}.jsonl`, line("b", "more"));
  const next = (await get(`/api/team/bots/1/conversation?after=${encodeURIComponent(first.newer ?? "")}`)) as ConversationAnswer;
  assert.deepEqual([next.entries.map(({ id }) => id), next.startsAgain], [["b"], false]);
  assert.ok(!log().includes("SECRET") && !log().includes(conversation));
});

test("the files of the images go away with the bot or the room that had them", async (context) => {
  const { folder, post, bot, token, origin } = await teamServer(context, fakeSession(context));
  await post("bots", bot("ant"));
  await post("bots", bot("bay"));
  const headers = { Authorization: `Bearer ${token}`, Origin: origin };
  const asJson = { ...headers, "Content-Type": "application/json" };
  const send = async (path: string, body: object) => (await fetch(`${origin}/api/${path}`, { method: "POST", headers: asJson, body: JSON.stringify(body) })).status;
  const ids = [1, 2, 3].map((number) => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`);
  for (const id of ids) assert.equal((await fetch(`${origin}/api/team/images/${id}`, { method: "POST", headers: { ...headers, "Content-Type": "application/octet-stream" }, body: Buffer.from(png(6, 4)) })).status, 200);
  const files = () => readdirSync(`${folder}/team/images/saved`).toSorted();
  const [ofBot = "", ofRoom = "", ofBoth = ""] = ids;
  assert.equal(await send("team/messages", { project: 1, to: [1], text: "look", images: [ofBot, ofBoth], request: randomUUID() }), 201);
  assert.ok((await send("rooms", { project: 1, name: "plans", members: [2] })) < 300);
  assert.equal(await send("rooms/1/messages", { text: "look", images: [ofRoom, ofBoth], id: randomUUID(), bots: [] }), 200);
  assert.deepEqual((await post("bots/1/remove")).answer, { isRemoved: true });
  await until(() => files().length === 2);
  assert.deepEqual(files(), [ofRoom, ofBoth]);
  assert.ok((await send("rooms/1/remove", {})) < 300);
  await until(() => files().length === 0);
});

test("each refusal has its own code, and the one of a folder in use says where the other agent is", async (context) => {
  const { session, folder, post, bot, team } = await teamServer(context, fakeSession(context));
  mkdirSync(`${folder}/ant/inside`);
  await post("bots", bot("ant"));
  const refusal = async (path: string, body: object = {}) => {
    const { status, code } = await post(path, body);
    return `${status} ${code}`;
  };
  assert.deepEqual(await Promise.all([{ name: "one", cardPrefix: "TWO" }, { name: "two", cardPrefix: "ONE" }, { name: "" }].map((body) => refusal("projects", body))), ["409 project_name_taken", "409 card_prefix_taken", "400 invalid_body"]);
  const creations = [{ name: "ant" }, { folder: `${folder}/ant` }, { folder: `${folder}/ant/inside` }, { folder: `${folder}/team` }, { folder: "bay" }, { agent: "devin" }, { project: 9 }, { description: "x".repeat(301) }, { project: "1" }, { name: " " }, { name: "a b" }, { name: "list" }];
  assert.deepEqual(await Promise.all(creations.map((changes) => refusal("bots", bot("bay", changes)))), [
    "409 name_taken", "409 folder_taken", "409 folder_overlaps_bot", "409 folder_of_team", "400 folder_not_found", "400 agent_not_supported", "404 project_not_found", "400 description_too_long", "400 invalid_body", "400 invalid_body", "400 invalid_name", "400 invalid_name",
  ]);
  assert.equal(existsSync(`${folder}/bay/AGENTS.md`), false);
  await post("bots", bot("bay"));
  assert.deepEqual([await refusal("bots/1/rename", { name: "bay" }), await refusal("bots/1/rename", { name: "a;b" }), await refusal("bots/1/rename"), await refusal("bots/9/rename", { name: "x" }), await refusal("bots/1/seen", { atMilliseconds: "1" }), await refusal("bots/1/seen", { atMilliseconds: -1 }), await refusal("bots/9/seen", { atMilliseconds: 1 }), await refusal("bots/1/describe"), await refusal("bots/1/describe", { description: "x".repeat(301) })], ["409 name_taken", "400 invalid_name", "400 invalid_body", "404 bot_not_found", "400 invalid_body", "400 invalid_body", "404 bot_not_found", "400 invalid_body", "400 description_too_long"]);
  assert.deepEqual([(await post("bots/1/rename", { name: "cod" })).status, (await post("bots/1/describe", { description: "writes" })).status, (await post("bots/1/seen", { atMilliseconds: 1 })).status], [204, 204, 204]);
  await until(() => team().bots[0]?.description === "writes" && team().bots.length === 2);
  assert.deepEqual(team().bots.map(({ name, description }) => [name, description]), [["cod", "writes"], ["bay", ""]]);
  assert.deepEqual([await refusal("bots/x/start"), await refusal("bots/9/start"), await refusal("bots/9/stop"), await refusal("bots/9/remove"), await refusal("bots/01/stop")], Array.from({ length: 5 }, () => "404 bot_not_found"));

  session.run("run", "--name=other", `--cwd=${folder}/ant/inside`, "--", `${folder}/droid`, "x");
  const busy = await post("bots/1/start");
  assert.deepEqual([busy.status, busy.code, busy.address], [409, "agent_in_folder", "t1"]);
  assert.deepEqual([await refusal("left-over/close", { address: "t1", createdAtMilliseconds: 1 }), await refusal("left-over/close", { address: "--all", createdAtMilliseconds: 1 }), await refusal("left-over/close", { address: "t1" }), await refusal("left-over/close")], ["409 not_left_over", "409 not_left_over", "400 invalid_body", "400 invalid_body"]);
  assert.equal(JSON.parse(session.run("get", "--json", "t1")).state, "live");
});

test("the user chooses the lead on the page, every open page receives it, and each refusal has its code", async (context) => {
  const { post, bot, team } = await teamServer(context, fakeSession(context));
  await post("bots", bot("ant"));
  await post("bots", bot("bay"));
  await until(() => team().bots.length === 2);
  const choose = async (body: object, id = 1) => {
    const { status, code, answer } = await post(`bots/${id}/lead`, body);
    return [status, code ?? answer];
  };
  for (const body of [{ version: 1 }, { lead: 2 }, { version: 1, lead: "bay" }, { version: "1", lead: 2 }]) assert.deepEqual(await choose(body), [400, "invalid_body"]);
  assert.deepEqual(await choose({ version: 1, lead: 2 }), [200, { version: 2 }]);
  await until(() => team().bots[0]?.lead.version === 2);
  assert.deepEqual([team().bots[0]?.lead, team().bots[0]?.leadChange], [{ version: 2, bot: 2, removed: null }, null]);
  assert.deepEqual([await choose({ version: 1, lead: null }), await choose({ version: 1, lead: 1 }, 2), await choose({ version: 2, lead: 1 }), await choose({ version: 2, lead: 9 }), await choose({ version: 1, lead: 1 }, 9)], [[409, "lead_changed"], [409, "lead_circle"], [409, "lead_itself"], [409, "lead_not_found"], [404, "bot_not_found"]]);
  assert.deepEqual(await choose({ version: 2, lead: null }), [200, { version: 3 }]);
});

test("the user chooses the class and the color of a bot from the lists, and every page that is open receives them", async (context) => {
  const { folder, post, bot, team } = await teamServer(context, fakeSession(context));
  assert.equal((await post("bots", bot("ant", { class: "gardener" }))).code, "invalid_body");
  await post("bots", bot("ant"));
  await until(() => team().bots.length === 1);
  assert.deepEqual(team().bots[0]?.look, noLook);
  const choose = async (body: object, id = 1) => {
    const { status, code, answer } = await post(`bots/${id}/look`, body);
    return [status, code ?? answer];
  };
  for (const body of [{ version: 1, class: "gardener" }, { version: 1, color: "#ec5b66" }, { version: 1, class: "mage", color: "gold" }, { version: 1, class: null }, { version: 1 }, { class: "mage" }, { version: "1", class: "mage" }]) assert.deepEqual(await choose(body), [400, "invalid_body"], JSON.stringify(body));
  assert.deepEqual(await choose({ version: 1, class: "mage", color: "red" }), [200, { version: 2 }]);
  await until(() => team().bots[0]?.look.version === 2);
  assert.deepEqual(team().bots[0]?.look, { version: 2, class: "mage", color: "red" });
  assert.deepEqual([await choose({ version: 1, color: "blue" }), await choose({ version: 1, color: "blue" }, 9)], [[409, "look_changed"], [404, "bot_not_found"]]);
  writeIn(`${folder}/team/team.db`, "update bot set class = 'gardener', color = 'gold'");
  assert.deepEqual(await choose({ version: 2, color: "teal" }), [200, { version: 3 }]);
  await until(() => team().bots[0]?.look.version === 3);
  assert.deepEqual(team().bots[0]?.look, { version: 3, class: null, color: "teal" });
});

test("the user groups the bots by category, and every page that is open receives each change", async (context) => {
  const { post, bot, team } = await teamServer(context, fakeSession(context));
  for (const name of ["ant", "bay"]) await post("bots", bot(name));
  await until(() => team().bots.length === 2);
  assert.deepEqual(team().categories, [{ project: 1, version: 1, categories: [] }]);
  const ask = async (path: string, body: object) => {
    const { status, code, answer } = await post(path, body);
    return [status, code ?? answer];
  };
  const seen = async (version: number) => {
    await until(() => team().categories[0]?.version === version);
    return team().categories[0]?.categories;
  };
  assert.deepEqual(await ask("projects/1/categories", { version: 1, name: "builders" }), [201, { id: 1, version: 2 }]);
  assert.deepEqual(await ask("projects/1/categories", { version: 2, name: "writers" }), [201, { id: 2, version: 3 }]);
  assert.deepEqual(await ask("bots/1/category", { version: 3, category: 1 }), [200, { version: 4 }]);
  assert.deepEqual(await seen(4), [{ id: 1, name: "builders", bots: [1] }, { id: 2, name: "writers", bots: [] }]);
  assert.deepEqual(await ask("bots/1/category", { version: 4, category: 2 }), [200, { version: 5 }]);
  assert.deepEqual(await ask("projects/1/categories/order", { version: 5, order: [2, 1] }), [200, { version: 6 }]);
  assert.deepEqual(await ask("categories/1/rename", { version: 6, name: "painters" }), [200, { version: 7 }]);
  assert.deepEqual(await seen(7), [{ id: 2, name: "writers", bots: [1] }, { id: 1, name: "painters", bots: [] }]);
  assert.deepEqual(await ask("categories/2/remove", { version: 7 }), [200, { version: 8 }]);
  assert.deepEqual(await seen(8), [{ id: 1, name: "painters", bots: [] }]);
  assert.deepEqual(team().bots.map(({ id }) => id), [1, 2]);

  const refusals: readonly (readonly [string, object, readonly [number, string]])[] = [
    ["projects/1/categories", { version: 8, name: " PAINTERS" }, [409, "category_name_taken"]],
    ["projects/1/categories", { version: 8, name: " " }, [400, "invalid_category_name"]],
    ["projects/1/categories", { version: 7, name: "new" }, [409, "categories_changed"]],
    ["projects/9/categories", { version: 1, name: "new" }, [404, "category_not_found"]],
    ["projects/1/categories/order", { version: 8, order: [] }, [400, "wrong_order"]],
    ["categories/2/remove", { version: 8 }, [404, "category_not_found"]],
    ["categories/x/remove", { version: 8 }, [404, "category_not_found"]],
    ["bots/9/category", { version: 8, category: 1 }, [404, "bot_not_found"]],
  ];
  for (const [path, body, expected] of refusals) assert.deepEqual(await ask(path, body), expected, path);
  const wrong: readonly (readonly [string, object])[] = [
    ["projects/1/categories", { name: "new" }], ["projects/1/categories", { version: 8 }], ["projects/1/categories/order", { version: 8, order: ["1"] }], ["projects/1/categories/order", { order: [1] }],
    ["categories/1/rename", { version: 8 }], ["categories/1/remove", {}], ["bots/1/category", { version: 8 }], ["bots/1/category", { category: 1 }], ["bots/1/category", { version: 8, category: "1" }],
  ];
  for (const [path, body] of wrong) assert.deepEqual(await ask(path, body), [400, "invalid_body"], `${path} ${JSON.stringify(body)}`);
  assert.equal(team().categories[0]?.version, 8);
});

test("Droid is offered for a new task and for a bot, Claude Code only for a bot, and a server without a team has no route of it", async (context) => {
  const { get, team } = await teamServer(context, fakeSession(context));
  assert.deepEqual(((await get("/api/tasks/options")) as { agents: unknown }).agents, ["droid"]);
  assert.deepEqual(team().agents, ["droid", "claude-small"]);
  const other = await run(context, withHome(fakeSession(context)));
  await until(() => other.states.length > 0);
  assert.equal(other.states.at(-1)?.team, null);
  const response = await fetch(`${other.origin}/api/team/projects`, { method: "POST", headers: { Authorization: `Bearer ${other.token}`, Origin: other.origin, "Content-Type": "application/json" }, body: "{}" });
  assert.equal(response.status, 404);
});

test("a bot of Droid receives a PNG, and a WebP is refused with the types and the size that Droid opens", async (context) => {
  const { origin, token, folder, post, team, bot } = await teamServer(context, fakeSession(context));
  const save = async (bytes: Buffer) => {
    const id = randomUUID();
    const answer = await fetch(`${origin}/api/team/images/${id}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, Origin: origin, "Content-Type": "application/octet-stream" }, body: new Uint8Array(bytes) });
    assert.equal(answer.status, 200);
    return id;
  };
  await post("bots", bot("ant", { agent: "droid", folder: `${folder}/ant` }));
  await until(() => team().bots[0]?.images === "seen");
  assert.equal(team().bots[0]?.files, "agentCannot");
  const [good, other] = [await save(png(6, 4)), await save(webp.lossy(6, 4))];
  const send = (images: readonly string[]) => post("messages", { request: randomUUID(), project: 1, to: [1], text: "look", images });
  const { status, code, answer } = await send([good, other]);
  assert.deepEqual([status, code, answer.error?.message], [409, "images_not_seen", "Can't open one of these images: ant. The agent opens only PNG, JPEG and GIF of up to 5 MB. Nothing was sent."]);
  assert.equal((await send([good])).status, 201);
});

test("the server keeps the name of the user from the bots, and has the routes of the questions", async (context) => {
  const { post, bot, states } = await teamServer(context, fakeSession(context));
  assert.deepEqual(states.at(-1)?.inbox, { lines: [], areQuestionsKnown: true, botsWithNameOfUser: [] });
  const taken = await post("bots", bot("ant", { name: "Zoe" }));
  assert.deepEqual([taken.status, taken.code], [409, "name_of_user"]);
  assert.equal((await post("bots", bot("ant"))).status, 201);
  assert.equal((await post("bots/1/rename", { name: "zoe" })).code, "name_of_user");
  assert.equal((await post("inbox/calls/1/done")).code, "call_not_found");
});

test("the server sends the lines of the inbox with its own data, and each one leaves with its button", async (context) => {
  const { folder, post, bot, states } = await teamServer(context, fakeSession(context));
  const path = `${folder}/team/team.db`;
  const inbox = () => states.at(-1)?.inbox?.lines ?? [];
  const seen = async (...kinds: readonly string[]) => {
    await post("bots/1/describe", { description: `sees ${kinds.join(" and ")}` });
    await until(() => inbox().map(({ kind }) => kind).join() === kinds.join(), () => `, with ${JSON.stringify(inbox())}`);
  };
  ["maple", "pebble"].forEach((name) => mkdirSync(`${folder}/${name}`));
  await post("bots", bot("maple"));
  await post("bots", bot("pebble"));
  await post("pause");
  assert.equal((await post("bots/1/start")).status, 202);
  const write = async (number: number, to: number) => post("messages", { request: `00000000-0000-4000-8000-00000000000${number}`, project: 1, to: [to], text: `message ${number}` });
  assert.deepEqual([(await write(1, 1)).status, (await write(2, 1)).status, (await write(3, 2)).status], [201, 201, 201]);
  const now = Date.now();
  writeIn(path, "insert into mark (text, delivery, kind, sending_ms) values ('a', 1, 'message', 1)");
  writeIn(path, `update delivery set state = 'finished', session = 1, mark = 'a', sending_ms = 1, ended_ms = ${now} where id = 1`);
  writeIn(path, `insert into user_call (project, bot, delivery, paragraph, created_ms) values (1, 1, 1, '@zoe may I?', ${now})`);
  writeIn(path, "insert into mark (text, delivery, kind, sending_ms) values ('b', 2, 'message', 1)");
  writeIn(path, `update delivery set state = 'failed', reason = 'error of the model', session = 1, mark = 'b', sending_ms = 1, ended_ms = ${now} where id = 2`);
  writeIn(path, "update bot set off_reason = 'terminal closed' where id = 2");
  writeIn(path, `insert into pair_hold (first_bot, second_bot, held_ms) values (1, 2, ${now + 1})`);
  writeIn(path, `update delivery set stuck_ms = ${now - 20 * 60_000} where id = 3`);
  await seen("asks", "off", "waits", "failed", "pair");
  const [asks, off, , failed] = inbox();
  assert.deepEqual(asks, { kind: "asks", bot: 1, sinceMilliseconds: now, call: 1, calls: 1, place: { kind: "chat", delivery: 1 }, paragraph: "@zoe may I?" });
  assert.equal(off?.kind === "off" && off.reason, "terminal closed");
  assert.deepEqual(failed?.kind === "failed" && failed.failures, [{ delivery: 2, room: null, message: null, reason: "error of the model", text: "message 2" }]);

  assert.equal((await post("inbox/calls/1/done")).status, 204);
  await seen("off", "waits", "failed", "pair");
  assert.equal((await post("inbox/deliveries/2/done")).status, 204);
  await seen("off", "waits", "pair");
  assert.equal((await post("bots/1/release-pair", { other: 2, heldAtMilliseconds: now + 1 })).status, 204);
  await seen("off", "waits");
});

test("the server gives the tokens of a bot and the limits, and the state has a new mark after the reading", async (context) => {
  const { folder, post, get, bot, states } = await teamServer(context, fakeSession(context));
  await post("bots", bot("ant"));
  const home = `${folder}/home`;
  const place = `${home}/.claude/projects/${`${folder}/ant`.replace(/[^a-zA-Z0-9]/g, "-")}`;
  mkdirSync(place, { recursive: true });
  const usage = { input_tokens: 1, cache_creation_input_tokens: 2, cache_read_input_tokens: 3, output_tokens: 4 };
  writeFileSync(`${place}/one.jsonl`, `${JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(), cwd: `${folder}/ant`, message: { id: "a", model: "model-a", usage } })}\n`);
  const first = (await get("/api/usage?project=1")) as UsageView;
  assert.deepEqual([first.usage, first.limits], [{ kind: "firstReading" }, [{ agent: "claude-small", kind: "nothingSaved" }]]);
  const mark = states.at(-1)?.usage;
  const last: UsageView[] = [];
  for (const limit = Date.now() + 10_000; last.at(-1)?.usage.kind !== "ready"; await new Promise((resolve) => setTimeout(resolve, 50))) {
    assert.ok(Date.now() < limit, "the reading didn't end");
    last.push((await get("/api/usage?project=1")) as UsageView);
  }
  const read = last.at(-1)?.usage;
  assert.deepEqual(read?.kind === "ready" && read.allTime.kind === "known" && read.allTime.team, { input: 1, cacheWritten: 2, cacheRead: 3, output: 4 });
  await until(() => states.at(-1)?.usage !== mark);
});

test("the server gives the tokens of a bot of Antigravity, and says that its limits are not told", async (context) => {
  const { folder, post, get, bot } = await teamServer(context, fakeSession(context), { gravity: "agy" });
  assert.ok((await post("bots", bot("ant", { agent: "gravity" }))).answer.id);
  const conversation = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const data = `${folder}/home/.gemini/antigravity-cli`;
  const logs = `${data}/brain/${conversation}/.system_generated/logs`;
  mkdirSync(logs, { recursive: true });
  writeFileSync(`${data}/history.jsonl`, `${JSON.stringify({ workspace: realpathSync(`${folder}/ant`), conversationId: conversation })}\n`);
  writeFileSync(`${logs}/transcript_full.jsonl`, `${JSON.stringify({ type: "PLANNER_RESPONSE", status: "DONE", created_at: new Date().toISOString(), response_id: "a", model: "model-a", input_tokens: 1, cache_read_tokens: 3, output_tokens: 4 })}\n`);
  const views: UsageView[] = [];
  for (const limit = Date.now() + 10_000; views.at(-1)?.usage.kind !== "ready"; await new Promise((resolve) => setTimeout(resolve, 50))) {
    assert.ok(Date.now() < limit, "the reading didn't end");
    views.push((await get("/api/usage?project=1")) as UsageView);
  }
  const { usage, limits } = views.at(-1) ?? assert.fail();
  assert.deepEqual([usage.kind === "ready" && usage.allTime.kind === "known" && usage.allTime.team, limits], [{ input: 1, cacheWritten: 0, cacheRead: 3, output: 4, writtenNotTold: true }, [{ agent: "gravity", kind: "notTold" }]]);
});

test("the page gets the old conversations of a bot and starts it with one of them", async (context) => {
  const { folder, post, get, bot, session } = await teamServer(context, fakeSession(context));
  await post("bots", bot("ant"));
  const home = `${folder}/home`;
  const place = `${home}/.claude/projects/${`${folder}/ant`.replace(/[^a-zA-Z0-9]/g, "-")}`;
  const id = "00000000-0000-4000-8000-000000000001";
  mkdirSync(place, { recursive: true });
  writeFileSync(`${place}/${id}.jsonl`, line("a", "<b>hello</b>").replace("{", `{"cwd":"${folder}/ant",`));
  assert.deepEqual(await get("/api/team/bots/1/old-conversations"), { present: null, conversations: [{ id, lastMessage: { author: "user", atMilliseconds: Date.parse("2026-01-01T00:00:00.000Z"), text: "<b>hello</b>" } }], unreadable: 0, hasMore: false });
  assert.equal(((await get("/api/team/bots/9/old-conversations")) as ErrorAnswer).error.code, "bot_not_found");

  assert.equal((await post("bots/1/start")).code, "conversation_not_chosen");
  for (const body of [{ conversation: "../x", isConfirmed: true }, { conversation: id }, { isConfirmed: true }]) assert.equal((await post("bots/1/start", body)).code, "invalid_body");
  assert.equal((await post("bots/1/start", { conversation: id.replace("1", "2"), isConfirmed: true })).code, "conversation_not_found");
  assert.equal((await post("bots/1/start", { conversation: id, isConfirmed: false })).code, "confirmation_needed");

  mkdirSync(`${home}/.claude/sessions`, { recursive: true });
  const mark = `${home}/.claude/sessions/${process.pid}.json`;
  writeFileSync(mark, JSON.stringify({ pid: process.pid, sessionId: id, cwd: "/w", startedAt: Date.now() }));
  const { status, answer } = await post("bots/1/start", { conversation: id, isConfirmed: true });
  assert.deepEqual([status, answer.error], [409, { ...answer.error, code: "conversation_open", process: process.pid, folder: "/w" }]);
  writeFileSync(mark, "{}");
  assert.equal((await post("bots/1/start", { conversation: id, isConfirmed: true })).status, 202);
  assert.deepEqual(JSON.parse(session.run("get", "--json", "t1")).argv.slice(-4, -2), ["--resume", id]);
  assert.deepEqual(((await get("/api/team/bots/1/old-conversations")) as OldConversationsAnswer).present, { id, isNew: false });
  assert.equal((await post("bots/1/start", { conversation: id, isConfirmed: true })).code, "conversation_not_offered");
});
