import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import type { WebSocket } from "ws";
import type { Address } from "../server/core/ports/address.ts";
import type { AttachOptions, Attachment, Terminal } from "../server/core/ports/terminals.ts";
import { createPageUse } from "../server/core/terminals/page-use.ts";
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

const notices = (browser: Browser) => browser.sent.filter((data) => typeof data === "string").map((data) => JSON.parse(String(data)) as { readonly type: string; readonly keys?: string; readonly number?: number });

function clocked() {
  const clock = { time: 0 };
  const timers: (() => void)[] = [];
  const after = (_milliseconds: number, run: () => void) => {
    timers.push(run);
    return () => void timers.splice(timers.indexOf(run), 1);
  };
  return { clock, timers, sockets: { now: () => clock.time, after } };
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
const problems: unknown[] = [];
const writtenWhenTold: number[] = [];
let writes = () => 0;

function served(read: () => Promise<Terminal | null> = () => Promise.resolve(running), createdAt = "5000", links: Parameters<typeof viewsOf>[2] = { type: (_address, send) => send() }, use?: Parameters<typeof viewsOf>[3]) {
  const time = clocked();
  const attached: ReturnType<typeof attachmentFor>[] = [];
  const sockets = createTerminalSockets(viewsOf({
    read,
    attach: (address, options) => {
      const opened = attachmentFor(address, options);
      attached.push(opened);
      return opened.attachment;
    },
  }, (_session, keys) => {
    keysTold.push(keys);
    writtenWhenTold.push(writes());
  }, links, use), (error) => void problems.push(error), time.sockets);
  const connect = async (parameters = { address: "vm/t1", createdAt }) => {
    const browser = new Browser();
    await sockets.route.accept(browser as unknown as WebSocket, parameters);
    return browser;
  };
  return { clock: time.clock, timers: time.timers, sockets, attached, connect };
}

const size = { type: "resize", columns: 90, rows: 25 };
const closed = (reason: string) => JSON.stringify({ type: "closed", reason });

test("the use of the page is told: when it attached, each input, each change of size and when it left", async () => {
  const use = createPageUse(() => 1);
  const { attached, connect } = served(undefined, undefined, undefined, use);
  const browser = await connect();
  browser.says(size);
  await settle();
  attached[0]?.options.onOutput(Uint8Array.of(27));
  browser.says({ type: "input", data: "\u001b[<64;1;2M", beat: 0 });
  browser.says({ type: "resize", columns: 60, rows: 15 });
  const present = use.of(running.session);
  attached[0]?.end("finished");
  await settle();
  assert.deepEqual([present, use.of(running.session).visits], [{ visits: [{ attachedAtMilliseconds: 1, leftAtMilliseconds: null }], resizedAtMilliseconds: [1], inputs: { wheel: { count: 1, firstAtMilliseconds: 1, lastAtMilliseconds: 1 } } }, [{ attachedAtMilliseconds: 1, leftAtMilliseconds: 1 }]]);
});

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
  browser.says({ type: "input", data: "before the size", beat: 1 });
  browser.says(size);
  browser.says({ type: "input", data: "while reading", beat: 1 });
  await settle();
  const [first = assert.fail()] = attached;
  browser.says({ type: "input", data: "before the screen", beat: 1 });
  first.options.onOutput(Uint8Array.of(1));
  browser.says({ type: "ping" });
  browser.says({ type: "input", data: "y\r", beat: 1 });
  assert.deepEqual(first.calls, [["write", "y\r"]]);
  assert.deepEqual(keysTold, ["y\r"]);
});

test("a key goes to the terminal before anything notes it", async () => {
  const { attached, connect } = served();
  const browser = await connect();
  browser.says(size);
  await settle();
  attached[0]?.options.onOutput(Buffer.from("ready"));
  browser.says({ type: "ping" });
  writtenWhenTold.length = 0;
  writes = () => attached[0]?.calls.filter((call) => Array.isArray(call) && call[0] === "write").length ?? 0;
  browser.says({ type: "input", data: "x", beat: 1 });
  assert.deepEqual(writtenWhenTold, [1]);
});

test("an error in a message closes only its own connection, and is told once", async () => {
  const failing = served(undefined, undefined, { type: () => { throw new Error("no write"); } });
  const [one, other] = [await failing.connect(), await failing.connect()];
  for (const browser of [one, other]) {
    browser.says(size);
    await settle();
    failing.attached.at(-1)?.options.onOutput(Buffer.from("ready"));
    browser.says({ type: "ping" });
  }
  problems.length = 0;
  one.says({ type: "input", data: "x", beat: 1 });
  assert.deepEqual([one.closedWith, other.closedWith, problems.map(String)], [1011, null, ["Error: no write"]]);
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
  slow.says({ type: "ping" });
  slow.says({ type: "input", data: "\u0003", beat: 1 });
  slow.says({ type: "input", data: "\u001b[?1;2c", beat: 0 });
  assert.deepEqual(first.calls, ["pause"]);
  slow.bufferedAmount = 0;
  slow.flushes[1]?.();
  slow.flushes[2]?.();
  assert.deepEqual(notices(slow).filter(({ type }) => type === "notSent"), [{ type: "notSent", keys: "\u0003" }]);
  slow.says({ type: "input", data: "n", beat: 1 });
  slow.says({ type: "seen" });
  slow.says({ type: "input", data: "y", beat: 1 });
  assert.deepEqual(first.calls, ["pause", "resume", ["write", "y"]]);
});

async function typing(links?: Parameters<typeof viewsOf>[2]) {
  const server = served(undefined, undefined, links);
  const browser = await server.connect();
  browser.says(size);
  await settle();
  const [attachment = assert.fail()] = server.attached;
  attachment.options.onOutput(Uint8Array.of(1));
  const key = (data: string, beat: number) => browser.says({ type: "input", data, beat });
  const written = () => attachment.calls.flatMap((call) => (Array.isArray(call) && call[0] === "write" ? [call[1]] : []));
  const lost = () => notices(browser).flatMap(({ type, keys }) => (type === "notSent" ? [keys] : []));
  return { ...server, browser, key, written, lost };
}

test("a key with a beat that is more than 3 s old is refused, and all after it until the page says it saw", async () => {
  const { browser, clock, key, written, lost } = await typing();
  browser.says({ type: "ping" });
  clock.time = 3000;
  key("b", 1);
  clock.time = 3001;
  key("\r", 1);
  browser.says({ type: "ping" });
  key("c", 2);
  assert.deepEqual([written(), lost()], [["b"], ["\r", "c"]]);
  browser.says({ type: "seen" });
  key("d", 2);
  key("\u001b[?1;2c", 0);
  assert.deepEqual(written(), ["b", "d", "\u001b[?1;2c"]);
});

test("beats go only while keys or pings arrive, and stop 10 s after the last one", async () => {
  const { browser, clock, timers } = await typing();
  const beats = () => notices(browser).filter(({ type }) => type === "beat").length;
  assert.deepEqual([beats(), timers.length], [0, 0]);
  browser.says({ type: "ping" });
  clock.time = 9999;
  timers.shift()?.();
  assert.deepEqual([beats(), timers.length], [2, 1]);
  clock.time = 10_000;
  timers.shift()?.();
  assert.deepEqual([beats(), timers.length], [2, 0]);
});

test("a key that the workspace didn't take is told to the page, and nothing that isn't a key asks it", async () => {
  const asked: (() => void)[] = [];
  const { browser, key, written, lost } = await typing({ type: (_address, _send, lose) => void asked.push(lose) });
  browser.says({ type: "ping" });
  key("\u001b[<64;1;1M", 1);
  key("\u001b[I", 1);
  assert.deepEqual([asked.length, written().length], [0, 2]);
  key("\r", 1);
  asked[0]?.();
  key("x", 1);
  assert.deepEqual([asked.length, lost()], [1, ["\r", "x"]]);
});

test("what xterm.js sends by itself doesn't start the beats", async () => {
  const { browser, timers, written } = await typing();
  browser.says({ type: "input", data: "\u001b[24;80R", beat: 0 });
  browser.says({ type: "input", data: "\u001b[<64;1;1M", beat: 0 });
  assert.deepEqual([written().length, timers.length, notices(browser)], [2, 0, []]);
});
