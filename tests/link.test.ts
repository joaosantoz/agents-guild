import assert from "node:assert/strict";
import test from "node:test";
import { followTerminal, type LinkOptions, type LinkStatus } from "../web/terminals/link.ts";
import { layoutFor, opened } from "../web/terminals/open.ts";
import { documentWithStyleNonce } from "../web/terminals/styled.ts";

const settle = () => new Promise((resolve) => setImmediate(resolve));

function page(status: () => Promise<number> = () => Promise.resolve(204)) {
  const connections: { readonly listeners: Parameters<LinkOptions["open"]>[0]; readonly sent: string[]; isClosed: boolean }[] = [];
  const timers: (() => void)[] = [];
  const delays: number[] = [];
  const statuses: LinkStatus[] = [];
  const screen: unknown[] = [];
  let size = { columns: 80, rows: 24 };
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
    size: () => size,
    onReset: () => void screen.push("reset"),
    onBytes: (bytes) => void screen.push(bytes[0]),
    onStatus: (next) => void statuses.push(next),
  });
  const connection = (index = connections.length - 1) => connections[index] ?? assert.fail();
  const connect = (byte = 1) => {
    connection().listeners.onOpen();
    connection().listeners.onBytes(Uint8Array.of(byte));
  };
  const lose = async () => {
    connection().listeners.onClose();
    await settle();
  };
  const typed = () => connections.flatMap(({ sent }) => sent).map((text) => JSON.parse(text)).filter(({ type }) => type === "input").map(({ data }) => data as string);
  return { link, connections, connection, connect, lose, typed, timers, delays, statuses, screen, grow: () => (size = { columns: 100, rows: 30 }) };
}

test("a key typed without a connection is dropped, and never sent later", async () => {
  const terminal = page();
  terminal.link.type("too early");
  terminal.connection().listeners.onOpen();
  terminal.link.type("before the screen");
  terminal.connection().listeners.onBytes(Uint8Array.of(1));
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

const terminal = (key: string) => ({ key, address: key, createdAtMilliseconds: 1, title: key });

test("the grid keeps as many terminals as it shows, without repeating one", () => {
  const two = [terminal("a"), terminal("b")];
  assert.equal(opened(two, terminal("a"), 2), two);
  assert.deepEqual(opened(two, terminal("c"), 2).map(({ key }) => key), ["b", "c"]);
  assert.deepEqual([layoutFor(1, 1), layoutFor(1, 2), layoutFor(2, 3), layoutFor(4, 1), layoutFor(4, 5)], [1, 2, 4, 4, 4]);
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
