import assert from "node:assert/strict";
import test from "node:test";
import { formatAddress, parseAddress } from "../server/core/ports/address.ts";

test("an address has a machine only when it names one", () => {
  assert.deepEqual(parseAddress("t4"), { machine: null, terminal: "t4" });
  assert.deepEqual(parseAddress("coder.example/t1b"), { machine: "coder.example", terminal: "t1b" });
});

test("an address is written as it was read", () => {
  ["t4", "coder.example/t4"].forEach((text) => {
    const address = parseAddress(text);
    assert.ok(address);
    assert.equal(formatAddress(address), text);
  });
});

test("a text that isn't an address is refused", () => {
  ["", "/t4", "example/", "example/other/t4", "--force", "-x/t4", "example/-t4", "t4 ", "t4\n", "a b/t4", "task", "example/task"].forEach((text) => assert.equal(parseAddress(text), null, JSON.stringify(text)));
});
