import assert from "node:assert/strict";
import test from "node:test";
import { isOnlyMovement } from "../server/core/messages/keys.ts";
import type { Attachment, SendReport, Session, Terminal, Terminals } from "../server/core/ports/terminals.ts";
import { createSendHolds, longestHold } from "../server/core/terminals/send-holds.ts";
import { viewsOf } from "../server/core/terminals/views.ts";

const settle = () => new Promise((resolve) => setImmediate(resolve));
const mouse = (code: number, end = "M") => `\u001b[<${code};20;10${end}`;
const [move, drag, wheel, press, release] = [mouse(35), mouse(32), mouse(64), mouse(0), mouse(0, "m")];
const others = [press, release, press + release, move + press, release + move, "a", "\r", "\u001b", "\u001b[A", "\u001b[I", "\u001b[O", "\u001b[?1;2c", mouse(128), mouse(35, "m")];
const quiet = 3000;
const commandLimit = 10_000;
const second = (address: string, createdAtMilliseconds: number): Session => ({ address: { machine: null, terminal: address }, createdAtMilliseconds });
const [t1, t1Again, t2] = [second("t1", 1), second("t1", 2), second("t2", 1)];

function world() {
  const clock = { now: 0 };
  const timers = new Set<{ readonly at: number; readonly run: () => void }>();
  const after = (milliseconds: number, run: () => void) => {
    const timer = { at: clock.now + milliseconds, run };
    timers.add(timer);
    return () => void timers.delete(timer);
  };
  const written: string[] = [];
  const pasted: string[] = [];
  let lastInput = -Infinity;
  // As hc: it pastes after 3 s without input, and the command has 10 s.
  const pasteWhenQuiet: Terminals["send"] = (_address, text) => {
    const { promise, resolve } = Promise.withResolvers<SendReport>();
    const end = clock.now + commandLimit;
    const look = () => {
      if (clock.now >= end) return resolve({ kind: "unconfirmed" });
      if (clock.now - lastInput < quiet) return void after(Math.min(lastInput + quiet, end) - clock.now, look);
      pasted.push(text);
      resolve({ kind: "started" });
    };
    look();
    return promise;
  };
  const holds = createSendHolds(after);
  const view = async (session: Session) => {
    const open = viewsOf({
      read: async () => ({ session, isLive: true }) as Terminal,
      attach: () => ({ write: (text: string) => void (lastInput = clock.now, written.push(text)), ended: new Promise(() => undefined), close: () => undefined }) as unknown as Attachment,
    }, () => undefined, { type: (_address, send) => send() }, undefined, holds.isSending)(session.address.terminal, String(session.createdAtMilliseconds));
    const attach = (await open?.()) ?? assert.fail();
    const { write } = attach({ columns: 90, rows: 25 }, () => undefined);
    return (keys: string) => write(keys, () => undefined);
  };
  const advance = async (milliseconds: number, each: () => void = () => undefined) => {
    for (const end = clock.now + milliseconds; clock.now < end; ) {
      clock.now += 100;
      each();
      [...timers].filter(({ at }) => at <= clock.now).forEach((timer) => {
        timers.delete(timer);
        timer.run();
      });
      await settle();
    }
  };
  const send = (through: Terminals["send"], session = t1) => holds.around(through)(session.address, "hello", { onlyIfIdle: true, createdAtMilliseconds: session.createdAtMilliseconds });
  return { holds, view, advance, send, written, pasted, pasteWhenQuiet, timers };
}

test("a message arrives once while the mouse moves all the time over its terminal", async () => {
  const { view, advance, send, pasted, pasteWhenQuiet } = world();
  const write = await view(t1);
  await advance(1000, () => write(move));
  const sent = send(pasteWhenQuiet);
  await advance(commandLimit + 1000, () => write(move));
  assert.deepEqual([await sent, pasted], [{ kind: "started" }, ["hello"]]);
});

test("only movement and wheel stop during a send, and only in its terminal", async () => {
  const { view, send, written } = world();
  const [write, writeOther, writeAgain] = [await view(t1), await view(t2), await view(t1Again)];
  write(press);
  void send(() => new Promise(() => undefined));
  [move, drag, wheel, move + wheel, ...others].forEach(write);
  assert.deepEqual(written, [press, ...others]);
  written.length = 0;
  [writeOther, writeAgain].forEach((one) => one(move));
  assert.deepEqual(written, [move, move]);
  assert.deepEqual([move, drag, wheel, move + wheel].map(isOnlyMovement), [true, true, true, true]);
});

test("the movement is back after an answer, a refusal and an error", async () => {
  for (const report of [{ kind: "started" }, { kind: "refused", reason: "notIdle" }, null] as const) {
    const { holds, send, timers } = world();
    const { promise, resolve, reject } = Promise.withResolvers<SendReport>();
    const sent = send(() => promise).catch(() => null);
    assert.equal(holds.isSending(t1), true);
    if (report) resolve(report);
    if (!report) reject(new Error("no hc"));
    assert.deepEqual([await sent, holds.isSending(t1), timers.size], [report, false, 0]);
  }
});

test("a send that never answers gives the mouse back a little after the limit of the command", async () => {
  const { holds, send, advance } = world();
  void send(() => new Promise(() => undefined));
  await advance(commandLimit);
  assert.equal(holds.isSending(t1), true);
  await advance(longestHold - commandLimit);
  assert.equal(holds.isSending(t1), false);
});

test("the end of one send doesn't free another, in the same terminal or in a new one with its address", async () => {
  const { holds, send } = world();
  const { promise, resolve } = Promise.withResolvers<SendReport>();
  const first = send(() => promise);
  void send(() => new Promise(() => undefined));
  void send(() => new Promise(() => undefined), t1Again);
  resolve({ kind: "started" });
  await first;
  assert.deepEqual([t1, t1Again, t2].map(holds.isSending), [true, true, false]);
});
