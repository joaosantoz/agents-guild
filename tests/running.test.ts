import assert from "node:assert/strict";
import test from "node:test";
import { run } from "./running.ts";
import { fakeSession } from "./sessions.ts";

test("a server that ends before it opens fails its test at once, with what it wrote", async (context) => {
  await assert.rejects(run(context, fakeSession(context), { unknown: true }), /^AssertionError.*the server ended with code 1: .*unknown/s);
});
