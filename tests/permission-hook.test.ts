import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, request } from "node:http";
import { text } from "node:stream/consumers";
import test, { type TestContext } from "node:test";
import { spawn } from "node:child_process";
import { commandPath } from "../contract/command.ts";
import { permissionPath } from "../contract/permission.ts";
import type { HookReply } from "../server/core/ports/permissions.ts";
import type { Permissions } from "../server/core/team/permissions.ts";
import { permissionHookOf } from "../server/core/team/command-file.ts";
import { createPeers } from "../server/adapters/ps/peers.ts";
import { openCommandSocket, socketPathOf } from "../server/http/command.ts";
import { permissionRoutes } from "../server/http/permissions.ts";
import { parametersOf } from "../server/http/routes.ts";
import { client, start } from "./command-team.ts";
import { endProcess } from "./processes.ts";
import { until } from "./sessions.ts";
import { temporaryFolder } from "./team-folders.ts";

type Held = { process: number; readonly input: string | null; readonly reply: (reply: HookReply) => void; hasEnded: boolean };

async function socketIn(context: TestContext, isOn = true) {
  const folder = temporaryFolder(context);
  const held: Held[] = [];
  const log: string[] = [];
  const ask: Permissions["ask"] = (caller, input, reply) => {
    const one: Held = { process: 0, input, reply, hasEnded: false };
    void caller.then((found) => {
      one.process = found?.session ?? 0;
      held.push(one);
    });
    return () => void (one.hasEnded = true);
  };
  const socket = await openCommandSocket({ folder, client, peers: createPeers(), callerOf: async ([session = 0]) => ({ bot: 1, session, isDirect: true }), command: () => assert.fail("not a command"), permissions: isOn ? { ask } : null, log: (line) => void log.push(line) });
  context.after(() => socket.close().catch(() => undefined));
  const waits = async (count = 1) => {
    await until(() => held.length === count);
    return held[count - 1] ?? assert.fail();
  };
  return { folder, held, log, socket, waits };
}

const input = JSON.stringify({ tool_input: { command: "echo 'é' \"$SECRET\"\n" } });

test("the hook sends the exact text, waits, and writes only the decision", async (context) => {
  const { folder, held, log, waits } = await socketIn(context);
  const forms = { allow: { behavior: "allow" }, deny: { behavior: "deny", message: "The user denied this on the page of the team." } };
  for (const [index, decision] of (["allow", "deny"] as const).entries()) {
    const { pid, result } = start(folder, ["permission"], input);
    const one = await waits(index + 1);
    assert.equal(one.input, input);
    assert.ok(one.process > 0 && Math.abs(one.process - pid) < 100_000);
    one.reply(decision);
    assert.deepEqual(await result, { code: 0, errors: "", output: `${JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: forms[decision] } })}\n` });
  }
  assert.deepEqual([held.length, log], [2, ["guild permission", "guild permission"]]);
});

test("the answers of a question go in what the agent asked, and nothing else changes", async (context) => {
  const { folder, log, waits } = await socketIn(context);
  const asked = { questions: [{ question: "Which one? SECRET", later: [1, { a: null }] }], other: "é\u202e" };
  const answers = { "Which one? SECRET": 'a "b"\nc', __proto__: "x" };
  const { result } = start(folder, ["permission"], JSON.stringify({ tool_name: "AskUserQuestion", tool_input: asked }));
  (await waits()).reply({ answers });
  const { output, errors, code } = await result;
  assert.deepEqual([JSON.parse(output), errors, code], [{ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow", updatedInput: { ...asked, answers } } } }, "", 0]);
  assert.deepEqual(log, ["guild permission"]);
});

test("without a decision the hook writes nothing and ends well", async (context) => {
  const nothing = { code: 0, output: "", errors: "" };
  const { folder, waits, socket } = await socketIn(context);
  const asked = start(folder, ["permission"], input);
  (await waits()).reply(null);
  assert.deepEqual(await asked.result, nothing);
  assert.deepEqual(await start(folder, ["permission"], Buffer.from([0xff])).result, nothing);

  const left = start(folder, ["permission"], input);
  await waits(2);
  await socket.close();
  assert.deepEqual(await left.result, nothing);
  assert.deepEqual(await start(folder, ["permission"], input).result, nothing);

  const off = await socketIn(context, false);
  assert.deepEqual(await start(off.folder, ["permission"], input).result, nothing);
});

test("an answer that the hook doesn't know is no decision", async (context) => {
  const folder = temporaryFolder(context);
  const answers = [[200, '{"decision":"maybe"}'], [200, "text"], [200, "{}"], [200, '{"answers":{}}'], [200, '{"answers":{"a":1}}'], [200, '{"answers":["a"]}'], [500, '{"answers":{"a":"b"}}'], [500, '{"decision":"allow"}']] as const;
  let index = 0;
  const server = createServer((asked, response) => {
    const [status, body] = answers[index] ?? assert.fail();
    asked.resume().on("end", () => response.writeHead(status).end(body));
  }).listen(`${folder}/s`);
  await once(server, "listening");
  context.after(() => server.close());
  for (index = 0; index < answers.length; index += 1) {
    const hook = spawn(process.execPath, [client, `${folder}/s`, "team", "permission"], { stdio: ["pipe", "pipe", "inherit"] });
    hook.stdin.end(input);
    const [output, [code]] = await Promise.all([text(hook.stdout), once(hook, "exit")]);
    assert.deepEqual([output, code], ["", 0]);
  }
});

test("the server knows when a hook ends before its answer", async (context) => {
  const { folder, waits } = await socketIn(context);
  start(folder, ["permission"], input);
  const one = await waits();
  endProcess(one.process);
  await until(() => one.hasEnded);
});

test("a request that is too long for the socket arrives without its text", async (context) => {
  const { folder, waits } = await socketIn(context);
  const { result } = start(folder, ["permission"], JSON.stringify("x".repeat(1024 * 1024)));
  const one = await waits();
  assert.equal(one.input, null);
  one.reply(null);
  await result;
});

test("the socket of the team only receives a request: it doesn't list, read or answer one", async (context) => {
  const { folder, held } = await socketIn(context);
  const send = async (method: string, path: string, body: object) => {
    const sent = request({ socketPath: socketPathOf(folder), path, method });
    sent.end(method === "GET" ? undefined : JSON.stringify(body));
    const [response] = await once(sent, "response");
    response.resume();
    return response.statusCode;
  };
  assert.equal(await send("GET", permissionPath, {}), 404);
  for (const body of [{}, { input: 1 }, { request: randomUUID(), decision: "allow" }, { request: randomUUID(), answers: { a: "b" } }, { process: 1, input: "x" }]) assert.equal(await send("POST", permissionPath, body), 400);
  for (const kind of ["permission", "allow", "answerPermission", "question", "answerQuestion"]) assert.equal(await send("POST", commandPath, { action: { kind, request: randomUUID(), decision: "allow" } }), 400);
  assert.equal(held.length, 0);
});

test("the routes give the text only of an open request, and answer with the same text", async () => {
  const open = randomUUID();
  const content = { request: open, input, command: "touch a", folder: "/w", description: null, isInBackground: false, isOutsideSandbox: false, timeLimitMilliseconds: null };
  const calls: unknown[] = [];
  let result: ReturnType<Permissions["answer"]> = { kind: "sent" };
  const routes = permissionRoutes({
    textOf: (bot, id) => (bot === 3 && id === open ? content : null),
    answer: (...given) => {
      calls.push(given);
      return result;
    },
  });
  const send = async (method: "GET" | "POST", path: string, body: unknown = null, query = "") => {
    const route = routes.find((one) => one.method === method && parametersOf(one.pattern, path)) ?? assert.fail("no route");
    const { status, body: answer } = await route.answer({ parameters: parametersOf(route.pattern, path) ?? {}, query: new URLSearchParams(query), body });
    return [status, (answer as { readonly error?: { readonly code: string } }).error?.code ?? answer];
  };
  const place = "/api/team/bots/3/permission";
  assert.deepEqual(await send("GET", place, null, `request=${open}`), [200, content]);
  assert.deepEqual(await send("GET", place), [409, "permission_closed"]);
  assert.deepEqual(await send("GET", "/api/team/bots/x/permission"), [404, "bot_not_found"]);
  const answer = { request: open, input, decision: "allow" };
  for (const wrong of [null, {}, { ...answer, request: "1" }, { ...answer, input: null }, { ...answer, decision: "yes" }]) assert.deepEqual(await send("POST", place, wrong), [400, "invalid_body"]);
  assert.deepEqual(calls, []);
  assert.deepEqual(await send("POST", place, answer), [200, { kind: "sent" }]);
  assert.deepEqual(calls, [[3, open, input, "allow"]]);
  result = { kind: "alreadyAnswered", decision: "deny" };
  assert.deepEqual(await send("POST", place, answer), [200, result]);
  result = { kind: "closed" };
  assert.deepEqual(await send("POST", place, answer), [200, result]);
  result = { kind: "anotherInput" };
  assert.deepEqual(await send("POST", place, answer), [409, "permission_changed"]);
});

test("the line of the hook leaves no shell between it and the program that runs the line", async (context) => {
  const { folder, waits } = await socketIn(context);
  const shell = spawn("/bin/sh", ["-c", permissionHookOf(folder)], { stdio: ["pipe", "ignore", "inherit"] });
  const ended = once(shell, "exit");
  shell.stdin.end(input);
  const one = await waits();
  const parent = spawn("/bin/ps", ["-o", "ppid=", "-p", String(one.process)]);
  assert.equal(Number(await text(parent.stdout)), process.pid);
  one.reply(null);
  assert.deepEqual(await ended, [0, null]);
});
