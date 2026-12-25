import assert from "node:assert/strict";
import { once } from "node:events";
import { type AddressInfo, createServer } from "node:net";
import test, { type TestContext } from "node:test";
import { freePort, run } from "./running.ts";
import { fakeSession, until } from "./sessions.ts";

async function takenPort(context: TestContext): Promise<number> {
  const holder = createServer().listen(0, "127.0.0.1");
  context.after(() => holder.close());
  await once(holder, "listening");
  return (holder.address() as AddressInfo).port;
}

test("a server starts on another port when a program takes the chosen one", async (context) => {
  const taken = await takenPort(context);
  const ports = [taken];
  const { origin, states } = await run(context, fakeSession(context), {}, undefined, async () => ports.shift() ?? freePort());
  await until(() => states.length > 0);
  assert.deepEqual([ports, new URL(origin).port !== String(taken)], [[], true]);
});

test("a port that is always taken fails after 3 tries, and any other problem of the start fails at once", async (context) => {
  const taken = await takenPort(context);
  let choices = 0;
  const start = (port: number, configuration: object = {}) => {
    choices = 0;
    return run(context, fakeSession(context), configuration, undefined, async () => {
      choices += 1;
      return port;
    });
  };
  await assert.rejects(start(taken), new RegExp(`port: ${taken} is in use by another program`));
  assert.equal(choices, 3);
  await assert.rejects(start(-1), /port: must be a whole number/);
  assert.equal(choices, 1);
  // A test that asks for one port gets that one, or fails.
  await assert.rejects(start(-1, { port: taken }), /is in use by another program/);
  assert.equal(choices, 1);
});
