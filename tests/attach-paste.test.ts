import assert from "node:assert/strict";
import files, { readFileSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { attachTerminal } from "../server/adapters/hc/attach.ts";
import { createDescriptorWriter } from "../server/adapters/hc/descriptor-writer.ts";
import { until } from "./sessions.ts";
import { temporaryFolder } from "./team-folders.ts";

const full = () => Object.assign(new Error("full"), { code: "EAGAIN" });

// A descriptor that takes `space` bytes and is then full, and a clock that the test moves.
function world(space: number) {
  const state = { isOpen: true, space, written: "", tries: 0 };
  const timers: { readonly milliseconds: number; readonly act: () => void }[] = [];
  const write = createDescriptorWriter({
    descriptor: 7,
    isOpen: () => state.isOpen,
    write: (descriptor, bytes) => {
      assert.equal(descriptor, 7);
      assert.ok(state.isOpen, "a write after the end");
      state.tries += 1;
      if (state.space === 0) throw full();
      const part = Buffer.from(bytes).subarray(0, state.space);
      state.space -= part.length;
      state.written += part.toString("latin1");
      return part.length;
    },
    after: (milliseconds, act) => void timers.push({ milliseconds, act }),
  });
  const next = () => {
    const { milliseconds, act } = timers.shift() ?? assert.fail("nothing waits");
    act();
    return milliseconds;
  };
  return { state, timers, write, next };
}

test("after the end of a terminal nothing more is written, neither what waited nor a new text", () => {
  const { state, timers, write, next } = world(3);
  write("abcdef");
  assert.deepEqual([state.written, timers.length], ["abc", 1]);
  Object.assign(state, { isOpen: false, space: 100 });
  next();
  write("ghi");
  assert.deepEqual([state.written, state.tries, timers.length], ["abc", 2, 0]);
});

test("a text that waits goes whole and in order, with the ones that came after it", () => {
  const { state, write, next } = world(3);
  write("abcdef");
  write("");
  write("ghi");
  assert.equal(state.written, "abc");
  while (state.written.length < 9) {
    state.space = 2;
    next();
  }
  assert.equal(state.written, "abcdefghi");
});

test("a full terminal is tried again after a longer and longer pause, until it takes something", () => {
  const { state, write, next } = world(0);
  write("ab");
  assert.deepEqual(Array.from({ length: 7 }, next), [2, 4, 8, 16, 20, 20, 20]);
  state.space = 1;
  assert.deepEqual([next(), next(), state.written], [20, 1, "a"]);
});

test("another error ends the text that waits, and a long text gives its turn to the rest of the server", () => {
  const timers: (() => void)[] = [];
  const sizes: number[] = [];
  const write = createDescriptorWriter({ descriptor: 7, isOpen: () => true, write: (_, { length }) => (sizes.push(length), length), after: (_, act) => void timers.push(act) });
  write("x".repeat(100_000));
  assert.deepEqual([sizes, timers.length], [[65_536], 1]);
  timers.shift()?.();
  assert.deepEqual([sizes, timers.length], [[65_536, 34_464], 0]);
  const failing = createDescriptorWriter({ descriptor: 7, isOpen: () => true, write: () => { throw Object.assign(new Error("ended"), { code: "EIO" }); }, after: () => assert.fail("a try after the end") });
  failing("x");
});

function isTerminal(descriptor: number): boolean {
  try {
    return files.fstatSync(descriptor).isCharacterDevice();
  } catch {
    return false;
  }
}

function attachedTo(context: TestContext, program: string) {
  const folder = temporaryFolder(context);
  const command = join(folder, "hc");
  writeFileSync(command, `#!/bin/sh\nstty raw -echo\necho ready\n${program}\n`, { mode: 0o700 });
  const view = { text: "", ended: "" };
  const attachment = attachTerminal({ command, environment: { PATH: process.env["PATH"] } }, async () => true, { machine: null, terminal: "t1" }, { size: { columns: 80, rows: 24 }, historyLines: 0, onOutput: (bytes) => void (view.text += Buffer.from(bytes).toString()) });
  void attachment.ended.then((reason) => (view.ended = reason));
  context.after(attachment.close);
  return { folder, view, attachment };
}

test("a paste that waits when the program ends is never written again to the number of the terminal", async (context) => {
  const { writeSync } = files;
  context.after(() => {
    files.writeSync = writeSync;
    syncBuiltinESMExports();
  });
  // After the end, this number is free or is of another file.
  const targets: boolean[] = [];
  files.writeSync = ((descriptor: number, bytes: Uint8Array) => {
    targets.push(isTerminal(descriptor));
    return writeSync(descriptor, bytes);
  }) as typeof writeSync;
  syncBuiltinESMExports();
  const { view, attachment } = attachedTo(context, "sleep 0.5");
  await until(() => view.text.includes("ready"));
  // Until here, only the file of the program was written.
  targets.length = 0;
  attachment.write("p".repeat(100_000));
  await until(() => view.ended !== "");
  // A try that still waited would come in this time.
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.ok(targets.length > 10, "the paste waited and was tried again");
  assert.deepEqual(targets.filter((isRight) => !isRight), []);
});

test("a long paste arrives whole in a program that reads slowly", async (context) => {
  const { folder, view, attachment } = attachedTo(context, `exec "${process.execPath}" -e '
    const { readSync, writeFileSync } = require("node:fs"); const parts = []; let size = 0; const part = Buffer.alloc(4096);
    while (size < 200000) { const read = readSync(0, part); parts.push(Buffer.from(part.subarray(0, read))); size += read; if (parts.length % 10 === 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); }
    writeFileSync(process.argv[1] + "/got", Buffer.concat(parts));' "$(dirname "$0")"`);
  await until(() => view.text.includes("ready"));
  const paste = Array.from({ length: 25_000 }, (_, index) => String(index).padStart(7, "0")).join(" ").concat(".");
  attachment.write(paste);
  await until(() => view.ended !== "");
  assert.equal(readFileSync(join(folder, "got"), "utf8"), paste);
});
