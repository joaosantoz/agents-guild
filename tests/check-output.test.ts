import assert from "node:assert/strict";
import test from "node:test";
import { outputOfCheck } from "../server/core/team/check-output.ts";

const code = (...numbers: readonly number[]) => String.fromCodePoint(...numbers);
const escape = code(0x1b);

test("the output of a Check keeps its last 3,000 characters, and never cuts one in the middle", () => {
  assert.equal(outputOfCheck(`${"a".repeat(3000)}${"🌱".repeat(2999)}z`), `${"🌱".repeat(2999)}z`);
  assert.equal(outputOfCheck("two lines\n\tand a tab\n"), "two lines\n\tand a tab");
});

test("the output of a Check has no colours, titles or invisible characters", () => {
  assert.equal(outputOfCheck(`${escape}[1;31mred${escape}[0m ${escape}]0;title${code(7)}after ${escape}]8;;link${escape}\\text${escape}(B`), "red after text");
  assert.equal(outputOfCheck(`a${code(0x202e)}b${code(0x200b)}c${code(0)}d${code(0x9b)}e${code(0x2028)}f`), "abcdef");
  assert.equal(outputOfCheck("10%\r20%\r\ndone"), "10%\n20%\ndone");
});
