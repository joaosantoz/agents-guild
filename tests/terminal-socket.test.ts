import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import type { WebSocket } from "ws";
import type { Address } from "../server/core/ports/address.ts";
import type { AttachOptions, Attachment, Terminal } from "../server/core/ports/terminals.ts";
import { viewsOf } from "../server/core/terminals/views.ts";
import { createTerminalSockets } from "../server/http/terminals.ts";

const settle = () => new Promise((resolve) => setImmediate(resolve));
const running = { session: { address: { machine: "vm", terminal: "t1" }, createdAtMilliseconds: 5000 }, isLive: true } as unknown as Terminal;

class Browser extends EventEmitter {
  readonly OPEN = 1;
  readyState = 1;
  bufferedAmount = 0;
  readonly sent: unknown[] = [];
  readonly flushes: (() => void)[] = [];
  closedWith: number | null = null;
  send(data: unknown, flushed: () => void) {
    this.sent.push(data);
    this.flushes.push(flushed);
  }
  close(code: number) {
    this.closedWith = code;
    this.leave();
  }
  leave() {
    if (this.readyState !== this.OPEN) return;
    this.readyState = 3;
    this.emit("close");
  }
  says(message: unknown) {
    this.emit("message", Buffer.from(typeof message === "string" ? message : JSON.stringify(message)), false);
  }
}

function attachmentFor(address: Address, options: AttachOptions) {
  const calls: unknown[] = [];
  const { promise: ended, resolve: end } = Promise.withResolvers<"detached" | "finished" | "lost">();
  const attachment: Attachment = {
    write: (text) => void calls.push(["write", text]),
    resize: (size) => void calls.push(["resize", size]),
    pause: () => void calls.push("pause"),
    resume: () => void calls.push("resume"),
    close: () => void calls.push("close"),
    ended,
  };
  return { address, options, calls, attachment, end };
}

const keysTold: string[] = [];

function served(read: () => Promise<Terminal | null> = () => Promise.resolve(running), createdAt = "5000") {
  const attached: ReturnType<typeof attachmentFor>[] = [];
  const sockets = createTerminalSockets(viewsOf({
    read,
    attach: (address, options) => {
      const opened = attachmentFor(address, options);
      attached.push(opened);
      return opened.attachment;
    },
  }, (_session, keys) => void keysTold.push(keys)));
  const connect = async (parameters = { address: "vm/t1", createdAt }) => {
    const browser = new Browser();
    await sockets.route.accept(browser as unknown as WebSocket, parameters);
    return browser;
  };
  return { sockets, attached, connect };
}

const size = { type: "resize", columns: 90, rows: 25 };
const closed = (reason: string) => JSON.stringify({ type: "closed", reason });

test("the attach starts with the size of the page and 1000 lines of history, and passes bytes as they are", async () => {
  const { attached, connect } = served();
  const browser = await connect();
  await settle();
  assert.equal(attached.length, 0);
  browser.says(size);
  await settle();
  const [first = assert.fail()] = attached;
  assert.deepEqual([first.address, first.options.size, first.options.historyLines], [{ machine: "vm", terminal: "t1" }, { columns: 90, rows: 25 }, 1000]);
  const bytes = Uint8Array.of(27, 91, 255, 0);
  first.options.onOutput(bytes);
  assert.equal(browser.sent[0], bytes);
  browser.says({ type: "resize", columns: 60, rows: 15 });
  assert.deepEqual(first.calls, [["resize", { columns: 60, rows: 15 }]]);
});

test("a terminal that isn't the one the page saw is never attached", async () => {
  for (const [terminal, createdAt] of [[null, "5000"], [{ ...running, isLive: false }, "5000"], [running, "4999"]] as const) {
    const { attached, connect } = served(() => Promise.resolve(terminal), createdAt);
    const browser = await connect();
    browser.says(size);
    await settle();
    assert.deepEqual([attached.length, browser.sent, browser.closedWith], [0, [closed("finished")], 1000], createdAt);
  }
});

test("each connection reads the terminal again", async () => {
  let current: Terminal | null = running;
  const { attached, connect } = served(() => Promise.resolve(current));
  (await connect()).says(size);
  await settle();
  current = { ...running, session: { ...running.session, createdAtMilliseconds: 6000 } };
  const again = await connect();
  again.says(size);
  await settle();
  assert.deepEqual([attached.length, again.sent], [1, [closed("finished")]]);
});

test("a terminal that can't be read is reported as lost, to try again", async () => {
  const { connect } = served(() => Promise.reject(new Error("unavailable")));
  const browser = await connect();
  browser.says(size);
  await settle();
  assert.deepEqual(browser.sent, [closed("lost")]);
});

test("keys that arrive before the screen are dropped, never kept for later", async () => {
  keysTold.length = 0;
  const { attached, connect } = served();
  const browser = await connect();
  browser.says({ type: "input", data: "before the size" });
  browser.says(size);
  browser.says({ type: "input", data: "while reading" });
  await settle();
  const [first = assert.fail()] = attached;
  browser.says({ type: "input", data: "before the screen" });
  first.options.onOutput(Uint8Array.of(1));
  browser.says({ type: "input", data: "y\r" });
  assert.deepEqual(first.calls, [["write", "y\r"]]);
  assert.deepEqual(keysTold, ["y\r"]);
});

test("a message that isn't input or a size closes the connection", async () => {
  const wrong = ["not json", "null", { type: "input", data: 1 }, { type: "resize", columns: 0, rows: 10 }, { type: "resize", columns: 80, rows: 1001 }, { type: "resize", columns: 1.5, rows: 10 }, { type: "run" }];
  for (const message of wrong) {
    const { attached, connect } = served();
    const browser = await connect();
    browser.says(message);
    await settle();
    assert.deepEqual([browser.closedWith, attached.length], [1008, 0], JSON.stringify(message));
  }
  const browser = await served().connect();
  browser.emit("message", Buffer.from(JSON.stringify(size)), true);
  assert.equal(browser.closedWith, 1008);
});

test("an address that isn't one is refused before hc is asked", async () => {
  let reads = 0;
  const { connect } = served(() => Promise.resolve((reads += 1, running)));
  for (const parameters of [{ address: "--help", createdAt: "5000" }, { address: "t1", createdAt: "x" }]) assert.equal((await connect(parameters)).closedWith, 1008);
  assert.equal(reads, 0);
});

test("a page that left while the terminal was read gets no attach", async () => {
  const { attached, connect } = served();
  const browser = await connect();
  browser.says(size);
  browser.leave();
  await settle();
  assert.equal(attached.length, 0);
});

test("the attach ends with its page, and all of them with the server", async () => {
  const { sockets, attached, connect } = served();
  const browsers = [await connect(), await connect(), await connect()];
  browsers.forEach((browser) => browser.says(size));
  await settle();
  browsers[0]?.leave();
  assert.deepEqual(attached.map(({ calls }) => calls), [["close"], [], []]);
  attached[0]?.end("detached");
  await settle();
  sockets.closeAll();
  assert.deepEqual(attached.map(({ calls }) => calls), [["close"], ["close"], ["close"]]);
  assert.deepEqual(browsers[0]?.sent, []);
});

test("the end of the attach tells the page why", async () => {
  const { attached, connect } = served();
  const browser = await connect();
  browser.says(size);
  await settle();
  attached[0]?.end("detached");
  await settle();
  assert.deepEqual([browser.sent, browser.closedWith], [[closed("detached")], 1000]);
});

test("while 4 MiB wait to go out the PTY stops and keys are dropped, only for that page", async () => {
  const { attached, connect } = served();
  const [slow, fast] = [await connect(), await connect()];
  slow.says(size);
  fast.says(size);
  await settle();
  const [first = assert.fail(), second = assert.fail()] = attached;
  slow.bufferedAmount = 4 * 1024 * 1024 - 1;
  first.options.onOutput(Uint8Array.of(1));
  assert.deepEqual(first.calls, []);
  slow.bufferedAmount = 4 * 1024 * 1024;
  first.options.onOutput(Uint8Array.of(2));
  first.options.onOutput(Uint8Array.of(3));
  second.options.onOutput(Uint8Array.of(4));
  slow.flushes[0]?.();
  assert.deepEqual([first.calls, second.calls], [["pause"], []]);
  slow.says({ type: "input", data: "\r" });
  assert.deepEqual(first.calls, ["pause"]);
  slow.bufferedAmount = 0;
  slow.flushes[1]?.();
  slow.flushes[2]?.();
  slow.says({ type: "input", data: "y" });
  assert.deepEqual(first.calls, ["pause", "resume", ["write", "y"]]);
});
