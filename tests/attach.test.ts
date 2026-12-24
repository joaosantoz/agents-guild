import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { attachCommand } from "../server/adapters/hc/attach.ts";
import { createTerminals } from "../server/adapters/hc/terminals.ts";
import { parseAddress, type Address } from "../server/core/ports/address.ts";
import type { Attachment } from "../server/core/ports/terminals.ts";
import { privateSession, realHc, type Session, until } from "./sessions.ts";

const hc = realHc();
const skip = hc === null && "hc isn't installed";
const answersOfXterm = ["\u001b]10;rgb:ffff/ffff/ffff\u001b\\", "\u001b]11;rgb:0000/0000/0000\u001b\\", "\u001b]12;rgb:ffff/ffff/ffff\u001b\\", "\u001b[?1;2c"];
const recorder = `process.stdin.setRawMode(true); process.stdin.on("data", (data) => process.stdout.write("got " + JSON.stringify(data.toString()) + "\\r\\n")); process.stdout.write("ready\\r\\n");`;

function started(context: TestContext, command: readonly string[] = [process.execPath, "-e", recorder]) {
  const session = privateSession(context, hc ?? "");
  const address = parseAddress(JSON.parse(session.run("run", "--bg", "--json", "--no-parent", "--", ...command)).address) ?? assert.fail();
  return { session, address };
}

const record = (session: Session) => JSON.parse(session.run("get", "--json", "t1"));

function attached(context: TestContext, session: Session, address: Address, columns = 90, rows = 25) {
  const view = { text: "", ended: "" };
  const attachment: Attachment = createTerminals(session.options).attach(address, {
    size: { columns, rows },
    historyLines: 1000,
    onOutput: (bytes) => {
      const text = Buffer.from(bytes).toString();
      view.text += text;
      if (text.includes("\u001b[c")) answersOfXterm.forEach((answer) => attachment.write(answer));
    },
  });
  void attachment.ended.then((reason) => (view.ended = reason));
  context.after(() => attachment.close());
  return { view, attachment };
}

test("real hc: keys reach the program, the answers of xterm.js don't, and closing leaves it running", { skip }, async (context) => {
  const { session, address } = started(context);
  for (const connection of [1, 2]) {
    const { view, attachment } = attached(context, session, address);
    await until(() => view.text.includes("ready"));
    attachment.write(`key${connection}`);
    await until(() => view.text.includes(`got "key${connection}"`));
    assert.deepEqual(view.text.match(/got "[^"]*"/g)?.filter((line) => !line.includes("key")) ?? [], []);
    attachment.close();
    await until(() => view.ended === "detached");
    assert.equal(record(session).state, "live");
  }
});

test("real hc: the terminal takes the size of the page that typed last", { skip }, async (context) => {
  const { session, address } = started(context);
  const size = () => `${record(session).cols}x${record(session).rows}`;
  const large = attached(context, session, address, 120, 40);
  await until(() => large.view.text.includes("ready"));
  await until(() => size() === "120x40");
  const small = attached(context, session, address, 60, 15);
  await until(() => small.view.text.includes("ready"));
  await until(() => size() === "60x15");
  large.attachment.write("a");
  await until(() => size() === "120x40");
  small.attachment.write("b");
  await until(() => size() === "60x15");
});

test("real hc: a page that stops reading holds neither the program nor another page", { skip }, async (context) => {
  const dump = `sleep 1; i=0; while [ $i -lt 50000 ]; do echo line-$i-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa; i=$((i+1)); done; echo DUMP-OVER; exec cat`;
  const { session, address } = started(context, ["/bin/sh", "-c", dump]);
  const slow = attached(context, session, address);
  const fast = attached(context, session, address);
  await until(() => slow.view.text.length > 0);
  slow.attachment.pause();
  await until(() => fast.view.text.includes("DUMP-OVER"));
  assert.ok(!slow.view.text.includes("DUMP-OVER"));
  slow.attachment.resume();
  await until(() => slow.view.text.includes("DUMP-OVER"));
});

test("real hc: an attach says why it ended", { skip }, async (context) => {
  const { session, address } = started(context, ["/bin/cat"]);
  const detached = attached(context, session, address);
  await until(() => detached.view.text.includes("\u001b[2J"));
  detached.attachment.write("\u001c");
  await until(() => detached.view.ended === "detached");
  const open = attached(context, session, address);
  await until(() => open.view.text.includes("\u001b[2J"));
  session.run("kill", "--json", "t1");
  await until(() => open.view.ended === "finished");
  const late = attached(context, session, address);
  await until(() => late.view.ended === "finished");
});

test("real hc: a size that changes while the attach is closing its PTY is ignored", { skip }, async (context) => {
  const { session, address } = started(context, ["/bin/cat"]);
  for (let round = 0; round < 5; round += 1) {
    const { view, attachment } = attached(context, session, address);
    await until(() => view.text.includes("\u001b[2J"));
    attachment.write("\u001c");
    const limit = Date.now() + 8000;
    while (!view.ended && Date.now() < limit) {
      attachment.resize({ columns: 80 + (Date.now() % 2), rows: 24 });
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.equal(view.ended, "detached");
  }
});

test("on Linux the attach starts in a way that ends it with the server", () => {
  const address = { machine: "vm", terminal: "t1" };
  const attach = ["attach", "--history=1000", "--", "vm/t1"];
  assert.deepEqual(attachCommand("linux", "/bin/hc", address, 1000), ["setpriv", ["--pdeathsig", "HUP", "--", "/bin/hc", ...attach]]);
  assert.deepEqual(attachCommand("darwin", "/bin/hc", address, 1000), ["/bin/hc", attach]);
});
