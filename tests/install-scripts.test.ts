import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("npm may run the install script of node-pty, in the version that is installed, and of no other package", () => {
  const { dependencies, allowScripts } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.deepEqual(allowScripts, { [`node-pty@${dependencies["node-pty"]}`]: true });
});
