import assert from "node:assert/strict";
import test from "node:test";
import { readableKeys } from "../web/terminals/keys.ts";
import { isKey } from "../server/core/messages/keys.ts";
import { automatic, followTerminal, type LinkOptions, type LinkStatus } from "../web/terminals/link.ts";
import { layoutFor, nextTerminalOf, opened, panelOf, replaced } from "../web/terminals/open.ts";
import { documentWithStyleNonce } from "../web/terminals/styled.ts";

const settle = () => new Promise((resolve) => setImmediate(resolve));

function page(status: () => Promise<number> = () => Promise.resolve(204)) {
  const connections: { readonly listeners: Parameters<LinkOptions["open"]>[0]; readonly sent: string[]; isClosed: boolean }[] = [];
  const timers: (() => void)[] = [];
  const delays: number[] = [];
  const statuses: LinkStatus[] = [];
  const screen: unknown[] = [];
  let size = { columns: 80, rows: 24 };
  const clock = { time: 0 };
  const lost: string[] = [];
  const link = followTerminal({
    open: (listeners) => {
      const connection = { listeners, sent: [] as string[], isClosed: false };
      connections.push(connection);
      return { send: (text) => void connection.sent.push(text), close: () => void (connection.isClosed = true) };
    },
    sessionStatus: status,
    after: (delay, run) => {
      delays.push(delay);
      timers.push(run);
    },
    now: () => clock.time,
    onNotSent: (keys) => void lost.push(keys),
    size: () => size,
    onReset: () => void screen.push("reset"),
    onBytes: (bytes) => void screen.push(bytes[0]),
    onStatus: (next) => void statuses.push(next),
  });
  const connection = (index = connections.length - 1) => connections[index] ?? assert.fail();
  const beat = (number = 1) => connection().listeners.onNotice(JSON.stringify({ type: "beat", number, freshMilliseconds: 2000 }));
  const connect = (byte = 1) => {
    connection().listeners.onOpen();
    connection().listeners.onBytes(Uint8Array.of(byte));
    beat();
  };
  const lose = async () => {
    connection().listeners.onClose();
    await settle();
  };
  const typed = () => connections.flatMap(({ sent }) => sent).map((text) => JSON.parse(text)).filter(({ type }) => type === "input").map(({ data }) => data as string);
  return { link, beat, clock, lost, connections, connection, connect, lose, typed, timers, delays, statuses, screen, grow: () => (size = { columns: 100, rows: 30 }) };
}

test("a key typed without a connection is dropped, and never sent later", async () => {
  const terminal = page();
  terminal.link.type("too early");
  terminal.connection().listeners.onOpen();
  terminal.link.type("before the screen");
  terminal.connection().listeners.onBytes(Uint8Array.of(1));
  terminal.beat();
  terminal.link.type("y");
  await terminal.lose();
  terminal.link.type("\r");
  terminal.timers.shift()?.();
  terminal.link.type("\r");
  terminal.connect();
  terminal.link.type("n");
  assert.deepEqual(terminal.typed(), ["y", "n"]);
});

test("each connection says its size and draws the screen again from the start", async () => {
  const terminal = page();
  terminal.connect(1);
  await terminal.lose();
  terminal.grow();
  terminal.timers.shift()?.();
  terminal.connect(2);
  assert.deepEqual(terminal.screen, ["reset", 1, "reset", 2]);
  assert.deepEqual(terminal.connections.map(({ sent }) => JSON.parse(sent[0] ?? "")), [{ type: "resize", columns: 80, rows: 24 }, { type: "resize", columns: 100, rows: 30 }]);
  terminal.link.resize({ columns: 60, rows: 15 });
  assert.deepEqual(JSON.parse(terminal.connection().sent.at(-1) ?? ""), { type: "resize", columns: 60, rows: 15 });
});

test("a lost connection is tried again, waiting longer each time", async () => {
  const terminal = page();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    terminal.connection().listeners.onNotice(JSON.stringify({ type: "closed", reason: "lost" }));
    await terminal.lose();
    terminal.timers.shift()?.();
  }
  assert.deepEqual(terminal.delays, [1000, 2000, 5000, 10_000, 10_000]);
  terminal.connect();
  await terminal.lose();
  assert.equal(terminal.delays.at(-1), 1000);
});

test("a finished terminal stays closed, and a detached one waits for the user", async () => {
  for (const reason of ["finished", "detached"] as const) {
    const terminal = page();
    terminal.connect();
    terminal.connection().listeners.onNotice(JSON.stringify({ type: "closed", reason }));
    await terminal.lose();
    assert.deepEqual([terminal.statuses.at(-1), terminal.timers.length], [reason, 0]);
    terminal.link.reconnect();
    assert.equal(terminal.connections.length, reason === "detached" ? 2 : 1);
  }
});

test("an old token ends the tries", async () => {
  const terminal = page(() => Promise.resolve(401));
  await terminal.lose();
  assert.deepEqual([terminal.statuses.at(-1), terminal.timers.length], ["refused", 0]);
});

test("a closed pane never connects again", async () => {
  const waiting = page();
  await waiting.lose();
  waiting.link.stop();
  waiting.timers.shift()?.();
  assert.equal(waiting.connections.length, 1);
  const open = page();
  open.connect();
  open.link.stop();
  assert.equal(open.connection().isClosed, true);
  await open.lose();
  assert.deepEqual([open.connections.length, open.timers.length], [1, 0]);
});

test("a large paste goes in pieces under the limit of the server, without cutting a character", () => {
  const terminal = page();
  terminal.connect();
  const paste = `${"\u0001".repeat(7999)}😀${"\u0001".repeat(20_000)}`;
  terminal.link.type(paste);
  assert.equal(terminal.typed().join(""), paste);
  assert.ok(terminal.typed().every((piece) => piece.isWellFormed()));
  assert.ok(terminal.connection().sent.every((text) => Buffer.byteLength(text) <= 64 * 1024));
});

const terminal = (key: string) => ({ key, address: key, createdAtMilliseconds: 1, title: key, bot: null });

test("the grid keeps as many terminals as it shows, without repeating one", () => {
  const two = [terminal("a"), terminal("b")];
  assert.equal(opened(two, terminal("a"), 2), two);
  assert.deepEqual(opened(two, terminal("c"), 2).map(({ key }) => key), ["b", "c"]);
  assert.deepEqual([layoutFor(1, 1), layoutFor(1, 2), layoutFor(2, 3), layoutFor(4, 1), layoutFor(4, 5)], [1, 2, 4, 4, 4]);
});

const maple = (address: string | null) => [{ id: 7, name: "maple", address }];

test("the panel of a terminal leads to the one that its bot has now, and only while there is another one", () => {
  const [old, now, other] = [terminal("old"), terminal("now"), terminal("other")];
  const panel = panelOf(old, maple("old"));
  assert.deepEqual([panel, panelOf(other, maple("old"))], [{ ...old, bot: 7 }, other]);
  assert.deepEqual(nextTerminalOf(panel, maple("now"), [old, now, other]), { bot: "maple", terminal: { ...now, bot: 7 } });
  const without = [nextTerminalOf(panel, maple("old"), [old]), nextTerminalOf(panel, maple(null), [old, now]), nextTerminalOf(panel, maple("now"), [old]), nextTerminalOf(panel, [], [now]), nextTerminalOf(other, maple("now"), [other, now])];
  assert.deepEqual(without, [null, null, null, null, null]);
});

test("a new terminal at the same address is another one", () => {
  const panel = panelOf(terminal("a"), maple("a"));
  const next = nextTerminalOf(panel, maple("a"), [{ ...terminal("a"), key: "a later" }]);
  assert.equal(next?.terminal.key, "a later");
});

test("the new terminal takes the place of the old one, and there is never a second panel of it", () => {
  const [a, b, c] = [terminal("a"), terminal("b"), terminal("c")];
  assert.deepEqual(replaced([a, b], "a", c), [c, b]);
  assert.deepEqual(replaced([a, b, c], "a", c), [b, c]);
});

test("the styles that xterm.js adds carry the nonce of the page, and nothing else does", () => {
  const made: Record<string, unknown>[] = [];
  const original = {
    querySelector: () => ({ content: "abc" }),
    createElement: (name: string) => {
      made.push({ name });
      return made.at(-1) as object;
    },
    title: "page",
    owner() {
      return this.title;
    },
  };
  const styled = documentWithStyleNonce(original);
  styled.createElement("style");
  styled.createElement("div");
  assert.deepEqual(made, [{ name: "style", nonce: "abc" }, { name: "div" }]);
  assert.equal(styled.owner(), "page");
});

const sentBy = (remote: ReturnType<typeof page>) => remote.connection().sent.map((text) => JSON.parse(text).type as string);

test("a key after a pause waits for the server to answer, and goes in order with its number", () => {
  const remote = page();
  remote.connect();
  remote.clock.time = 2000;
  remote.link.type("l");
  remote.link.type("s");
  assert.deepEqual([remote.typed(), sentBy(remote)], [[], ["resize", "ping"]]);
  remote.beat(2);
  assert.deepEqual(remote.connection().sent.slice(2).map((text) => JSON.parse(text)), [{ type: "input", data: "l", beat: 2 }, { type: "input", data: "s", beat: 2 }]);
});

test("without a beat in 2 s the keys are told as not sent, and the page connects again", () => {
  const remote = page();
  remote.connect();
  remote.clock.time = 2000;
  remote.link.type("ls");
  remote.link.type("\r");
  remote.timers.shift()?.();
  assert.deepEqual([remote.typed(), remote.lost, remote.connection().isClosed], [[], ["ls\r"], true]);
});

test("a beat in time keeps the connection, and a lost one drops what waited", async () => {
  const remote = page();
  remote.connect();
  remote.clock.time = 2000;
  remote.link.type("y");
  remote.beat(2);
  remote.timers.shift()?.();
  assert.deepEqual([remote.lost, remote.connection().isClosed], [[], false]);
  remote.clock.time = 4000;
  remote.link.type("\r");
  await remote.lose();
  assert.deepEqual(remote.lost, ["\r"]);
});

test("what the server refused is shown and answered as seen, and an answer of xterm.js doesn't ping", () => {
  const remote = page();
  remote.connect();
  remote.connection().listeners.onNotice(JSON.stringify({ type: "notSent", keys: "y" }));
  remote.clock.time = 9000;
  remote.link.type("\u001b[?1;2c");
  remote.link.type("\u001b]10;rgb:ffff/ffff/ffff\u001b\\");
  remote.link.type("\u001b[<64;1;1M");
  assert.deepEqual([remote.lost, sentBy(remote)], [["y"], ["resize", "seen", "input", "input", "input"]]);
});

test("keys that weren't sent are read as words", () => {
  assert.equal(readableKeys("ls -la\r\u001b\u0003\u001b[A"), "ls -la Enter Esc Ctrl+C [key]");
});

test("what was refused takes with it what the page still held", () => {
  const remote = page();
  remote.connect();
  remote.clock.time = 2000;
  remote.link.type("\r");
  remote.connection().listeners.onNotice(JSON.stringify({ type: "notSent", keys: "rm x" }));
  remote.beat(2);
  assert.deepEqual([remote.typed(), remote.lost], [[], ["rm x\r"]]);
});

test("the page and the server agree on what is a key", () => {
  const escape = String.fromCodePoint(27);
  const bell = String.fromCodePoint(7);
  const samples = ["a", "\r", `${escape}P`, `${escape}]`, `${escape}[A`, `${escape}[I`, `${escape}[?1;2c`, `${escape}[24;80R`, `${escape}[<0;1;1M`, `${escape}[<31;1;1M`, `${escape}[<32;1;1M`, `${escape}[<64;1;1M`, `${escape}]10;rgb:ff/ff/ff${bell}`, `${escape}]11;rgb:00/00/00${escape}\\`, `${escape}P1$r0m${escape}\\`];
  assert.deepEqual(samples.map((keys) => !automatic.test(keys)), samples.map(isKey));
});
