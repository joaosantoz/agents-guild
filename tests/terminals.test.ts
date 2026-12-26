import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { createTerminals } from "../server/adapters/hc/terminals.ts";
import { formatAddress } from "../server/core/ports/address.ts";
import type { NewTerminal, TerminalChange } from "../server/core/ports/terminals.ts";
import { endProcess } from "./processes.ts";
import { answers, commandsOf, fakeSession, privateSession, realHc, type Session, until } from "./sessions.ts";

const hc = realHc();
const difficult = ["it's \"quoted\"", "$(touch executed) `id` $HOME", "two\nlines", "", "--keep", "é ⛬"];
const newTerminal: NewTerminal = { machine: null, name: "example", directory: "/", labels: { "guild.branch": "a=b c" }, command: ["/bin/sleep", "60"] };

function followed(context: TestContext, session: Session) {
  const changes: TerminalChange[] = [];
  const following = createTerminals(session.options).follow((change) => void changes.push(change));
  context.after(() => following.stop());
  const updated = (field: string, value: unknown) => changes.some((change) => change.kind === "updated" && Object.entries(change.fields).some(([name, content]) => name === field && content === value));
  return { changes, following, updated };
}

const sessions: readonly { readonly name: string; readonly skip: string | false; readonly start: (context: TestContext) => Session }[] = [
  { name: "false hc", skip: false, start: fakeSession },
  { name: "real hc", skip: hc === null && "hc isn't installed", start: (context) => privateSession(context, hc ?? "") },
];

sessions.forEach(({ name, skip, start }) => {
  test(`${name}: a terminal is opened, read and followed until it is removed`, { skip }, async (context) => {
    const session = start(context);
    const terminals = createTerminals(session.options);
    const first = await terminals.open({ ...newTerminal, name: "first" });
    const { changes, updated } = followed(context, session);
    await until(() => changes.length > 0);
    assert.ok(changes[0]?.kind === "everything");
    assert.deepEqual(changes[0].terminals.map(({ session: { address } }) => address), [first]);

    const address = await terminals.open(newTerminal);
    const terminal = await terminals.read(address);
    assert.ok(terminal?.processId);
    assert.deepEqual({ ...terminal, session: null, foregroundProgram: null, foregroundDirectory: null }, {
      session: null, isLive: true, end: null, endsWithProgram: true, isProgramRunning: true, processId: terminal.processId, name: "example", title: "", directory: "/", command: newTerminal.command,
      foregroundProgram: null, foregroundDirectory: null, labels: newTerminal.labels, hasReportedStatus: false, status: null, statusChangedAtMilliseconds: null, turn: 0,
    });
    await until(() => changes.some((change) => change.kind === "replaced" && change.terminal.session.createdAtMilliseconds === terminal.session.createdAtMilliseconds));

    session.run("label", formatAddress(address), "where=here");
    await until(() => changes.some((change) => change.kind === "updated" && change.fields.labels?.where === "here"));
    assert.deepEqual((await terminals.list()).map(({ name: title, isLive }) => [title, isLive]), [["first", true], ["example", true]]);
    await terminals.close(address);
    await until(() => updated("isLive", false));
    assert.deepEqual((await terminals.read(address))?.end, { reason: "killed", exitCode: null });
    assert.equal((await terminals.list()).find(({ name: title }) => title === "example")?.isLive, false);
    session.run("rm", formatAddress(address));
    await until(() => changes.some(({ kind }) => kind === "removed"));
    assert.equal(await terminals.read(address), null);
  });

  test(`${name}: every argument arrives whole`, { skip }, async (context) => {
    const session = start(context);
    const terminals = createTerminals(session.options);
    const address = await terminals.open({ ...newTerminal, directory: session.folder, command: ["/bin/sh", "-c", "printf '%s\\0' \"$@\" > received; exec sleep 60", "sh", ...difficult] });
    assert.deepEqual((await terminals.read(address))?.command.slice(4), difficult);
    if (name === "false hc") return;
    const received = `${session.folder}/received`;
    await until(() => existsSync(received) && readFileSync(received, "utf8").split("\0").length > difficult.length);
    assert.deepEqual(readFileSync(received, "utf8").split("\0").slice(0, -1), difficult);
    assert.equal(existsSync(`${session.folder}/executed`), false);
  });

  test(`${name}: a name in use, an unknown machine and a missing terminal are told apart`, { skip }, async (context) => {
    const terminals = createTerminals(start(context).options);
    await terminals.open(newTerminal);
    await assert.rejects(terminals.open(newTerminal), { kind: "name_taken" });
    await assert.rejects(terminals.open({ ...newTerminal, name: "other", machine: "nowhere" }), { kind: "machine_unknown" });
    await assert.rejects(terminals.read({ machine: "nowhere", terminal: "t1" }), { kind: "machine_unknown" });
    assert.equal(await terminals.read({ machine: null, terminal: "t99" }), null);
    await assert.rejects(terminals.close({ machine: null, terminal: "t99" }), { kind: "not_found" });
    assert.deepEqual(await terminals.machines(), []);
  });
});

test("real hc: a kept terminal that loses its program is seen without one, and then without its protection", { skip: sessions[1]?.skip ?? false }, async (context) => {
  const session = privateSession(context, hc ?? "");
  const terminals = createTerminals(session.options);
  const { address: text } = JSON.parse(session.run("run", "--bg", "--json", "--no-parent", "--keep", "--", "/bin/sleep", "60"));
  const { changes, updated } = followed(context, session);
  await until(() => changes.length > 0);
  const address = { machine: null, terminal: text };
  assert.equal((await terminals.read(address))?.endsWithProgram, false);
  endProcess(JSON.parse(session.run("get", "--json", text)).pid, "SIGKILL");
  await until(() => updated("isProgramRunning", false));
  session.run("keep", text, "--off");
  await until(() => updated("endsWithProgram", true));
});

test("a list that hc doesn't answer is an error, never an empty one", async (context) => {
  const session = fakeSession(context);
  for (const answer of [{ code: 1 }, { output: "not JSON\n" }]) {
    answers(session, answer);
    await assert.rejects(createTerminals(session.options).list(), { kind: "unavailable" });
  }
});

test("a list that is on its way ends with the reading of the server, and leaves no command", async (context) => {
  const session = fakeSession(context);
  answers(session, { waits: true });
  const terminals = createTerminals(session.options);
  const listing = assert.rejects(terminals.list(), { kind: "unavailable" });
  await until(() => existsSync(`${session.folder}/arguments`));
  terminals.stopReading();
  await listing;
  await until(() => commandsOf(session).length === 0);
  rmSync(`${session.folder}/arguments`);
  await assert.rejects(terminals.list(), { kind: "unavailable" });
  assert.equal(existsSync(`${session.folder}/arguments`), false);
});

test("an empty answer never says that a terminal doesn't exist", async (context) => {
  const session = fakeSession(context);
  for (const output of ["", "not JSON", "null"]) {
    answers(session, { output });
    await assert.rejects(createTerminals(session.options).read({ machine: null, terminal: "t1" }), { kind: "unknown" });
  }
});

test("the arguments of hc are a list, with the options before the program", async (context) => {
  const session = fakeSession(context);
  answers(session, { output: `{"address":"example/t3"}` });
  const address = await createTerminals(session.options).open({ ...newTerminal, machine: "example", directory: "/a b", command: ["droid", "--force $(id)"] });
  assert.deepEqual(address, { machine: "example", terminal: "t3" });
  assert.deepEqual(JSON.parse(readFileSync(`${session.folder}/arguments`, "utf8")), ["run", "--bg", "--json", "--no-parent", "--on=example", "--cwd=/a b", "--name=example", "--label=guild.branch=a=b c", "--", "droid", "--force $(id)"]);
});

test("a command of one item is refused, because hc could read it as a line of shell", async (context) => {
  const session = fakeSession(context);
  await assert.rejects(createTerminals(session.options).open({ ...newTerminal, command: ["droid; id"] }), { kind: "invalid_params" });
  assert.equal(existsSync(`${session.folder}/arguments`), false);
});

test("each kind of error keeps its name, and any other is unknown", async (context) => {
  const session = fakeSession(context);
  const terminals = createTerminals(session.options);
  for (const kind of ["blocked", "config", "finished", "invalid_params", "machine_unknown", "name_taken", "not_found", "spawn_failed", "status_mismatch", "unavailable"]) {
    answers(session, { errorOutput: JSON.stringify({ error: { kind } }), code: 1 });
    await assert.rejects(terminals.machines(), { name: "HcError", kind });
  }
  for (const errorOutput of [`{"error":{"kind":"new_kind"}}`, `{"error":null}`, "not JSON", ""]) {
    answers(session, { errorOutput, code: 1 });
    await assert.rejects(terminals.machines(), { kind: "unknown" });
  }
  await assert.rejects(createTerminals({ ...session.options, command: `${session.folder}/missing` }).machines(), { kind: "not_started" });
});

test("an answer that can't be understood is an error, never an empty one", async (context) => {
  const session = fakeSession(context);
  const terminals = createTerminals(session.options);
  answers(session, { output: "{}" });
  await assert.rejects(terminals.machines(), { kind: "unknown" });
  await assert.rejects(terminals.read({ machine: null, terminal: "t1" }), { kind: "unknown" });
  await assert.rejects(terminals.open(newTerminal), { kind: "unknown" });
});

test("a command that takes too long is ended, and no error shows the prompt", async (context) => {
  const session = fakeSession(context);
  answers(session, { waits: true });
  const { runHc } = await import("../server/adapters/hc/command.ts");
  await assert.rejects(runHc(session.options, ["run", "SECRET"], 500), (error: Error & { kind?: string }) => error.kind === "timeout" && !`${error.stack} ${JSON.stringify(error)}`.includes("SECRET"));
});

test("the end of hc events is seen, also when hc doesn't exist", async (context) => {
  const session = fakeSession(context);
  const terminal = `{"address":"t1","created_ms":1,"state":"live","title":"two\u2028parts"}`;
  answers(session, { output: `{"seq":1,"terminals":[${terminal}]}\nnot JSON\n{"method":"heartbeat"}\n` });
  const { changes, following } = followed(context, session);
  await following.ended;
  assert.equal(changes.length, 1);
  assert.equal(changes[0]?.kind === "everything" && changes[0].terminals[0]?.title, "two\u2028parts");
  await createTerminals({ ...session.options, command: `${session.folder}/missing` }).follow(() => assert.fail()).ended;
});

test("a stop ends hc events, and the lines that had already arrived are left out", { timeout: 10_000 }, async (context) => {
  const session = fakeSession(context);
  await createTerminals(session.options).open(newTerminal);
  const live = followed(context, session);
  await until(() => live.changes.length > 0);
  live.following.stop();
  await live.following.ended;

  answers(session, { output: `{"seq":1,"terminals":[]}\n{"method":"missed","params":{"seq":2,"terminals":[]}}\n` });
  let count = 0;
  const following = createTerminals(session.options).follow(() => {
    count += 1;
    following.stop();
  });
  await following.ended;
  assert.equal(count, 1);
});

test("a message is typed with the condition asked, and only the five errors are a refusal", async (context) => {
  const session = fakeSession(context);
  const terminals = createTerminals(session.options);
  const address = { machine: "vm", terminal: "t1" };
  const report = async (answer: Parameters<typeof answers>[1], onlyIfIdle = false) => {
    answers(session, answer);
    const { ending: _ending, ...given } = { ending: null, ...(await terminals.send(address, "-x\ny", { onlyIfIdle, createdAtMilliseconds: 1 })) };
    return given;
  };
  const passed = () => JSON.parse(readFileSync(`${session.folder}/arguments`, "utf8"));
  assert.deepEqual(await report({ output: '{"started":true}' }, true), { kind: "started" });
  assert.deepEqual(passed(), ["send", "--json", "--if=idle", "--", "vm/t1", "-x\ny"]);
  assert.deepEqual(await report({ output: '{"started":false}' }), { kind: "unconfirmed" });
  assert.deepEqual(passed(), ["send", "--json", "--", "vm/t1", "-x\ny"]);
  assert.deepEqual(await report({ output: '{"started":null}' }), { kind: "unconfirmed" });
  answers(session, { errorOutput: '{"error":{"kind":"status_mismatch"}}', code: 1 });
  assert.deepEqual(await terminals.send(address, "x", { onlyIfIdle: false, onlyIfWorking: true, createdAtMilliseconds: 1 }), { kind: "refused", reason: "notWorking" });
  assert.deepEqual(passed(), ["send", "--json", "--if=working", "--", "vm/t1", "x"]);
  const refusals = { blocked: "blocked", finished: "finished", not_found: "terminalNotFound", machine_unknown: "machineNotFound", status_mismatch: "notIdle" };
  for (const [kind, reason] of Object.entries(refusals)) assert.deepEqual(await report({ errorOutput: JSON.stringify({ error: { kind } }), code: 1 }), { kind: "refused", reason });
  for (const kind of ["unavailable", "config", "invalid_params", "something_new"]) assert.deepEqual(await report({ errorOutput: JSON.stringify({ error: { kind } }), code: 1 }), { kind: "unconfirmed" });
});

test("a send says how its command ended, without its text", async (context) => {
  const session = fakeSession(context);
  const endingOf = async (answer: Parameters<typeof answers>[1]) => {
    answers(session, answer);
    const report = await createTerminals(session.options).send({ machine: null, terminal: "t1" }, "secret", { onlyIfIdle: false, createdAtMilliseconds: 1 });
    return "ending" in report ? report.ending : null;
  };
  assert.deepEqual(await endingOf({ output: '{"started":false,"turn":4,"status":"idle"}' }), { kind: "answered", started: false, turn: 4, status: "idle" });
  assert.deepEqual(await endingOf({ output: '{"started":"secret","status":"a secret"}' }), { kind: "answered", started: null, turn: null, status: null });
  assert.deepEqual(await endingOf({ errorOutput: '{"error":{"kind":"unavailable","message":"secret"}}', code: 1 }), { kind: "failed", error: "unavailable" });
  assert.deepEqual(await endingOf({ errorOutput: "secret", code: 1 }), { kind: "failed", error: "unknown" });
  assert.equal(await endingOf({ errorOutput: '{"error":{"kind":"blocked"}}', code: 1 }), null);
});

test("a send that takes 10 s is ended and not confirmed", async (context) => {
  const session = fakeSession(context);
  answers(session, { waits: true });
  const started = Date.now();
  assert.deepEqual(await createTerminals(session.options).send({ machine: null, terminal: "t1" }, "Example", { onlyIfIdle: false, createdAtMilliseconds: 1 }), { kind: "unconfirmed", ending: { kind: "timeLimit" } });
  assert.ok(Date.now() - started >= 9000);
});

test("a machine answers when hc reads its terminal or says it isn't there, and not when it can't reach it", async (context) => {
  const session = fakeSession(context);
  const terminals = createTerminals(session.options);
  const ask = (answer: Parameters<typeof answers>[1]) => {
    answers(session, answer);
    return terminals.answers({ machine: "vm", terminal: "t1" }, 2000);
  };
  assert.equal(await ask({ output: "{}" }), true);
  assert.deepEqual(JSON.parse(readFileSync(`${session.folder}/arguments`, "utf8")), ["get", "--json", "vm/t1"]);
  for (const kind of ["not_found", "finished"]) assert.equal(await ask({ errorOutput: JSON.stringify({ error: { kind } }), code: 1 }), true);
  for (const kind of ["unavailable", "machine_unknown"]) assert.equal(await ask({ errorOutput: JSON.stringify({ error: { kind } }), code: 1 }), false);
  assert.equal(await ask({ waits: true }), false);
});
