import assert from "node:assert/strict";
import test from "node:test";
import { choose, rulesFor } from "../scripts/changed/choice.ts";

const files = (entries: Record<string, string>) => new Map(Object.entries(entries));
const chosen = (changed: readonly string[], entries: Record<string, string>) => choose(changed, files(entries)).tests;
const far = (length: number) => Object.fromEntries(Array.from({ length }, (_, index) => [`tests/far${index}.test.ts`, `import "./world.ts";`]));

test("a changed test is chosen, and one that was deleted isn't", () => {
  assert.deepEqual(chosen(["tests/maple.test.ts", "tests/gone.test.ts"], { "tests/maple.test.ts": "", "tests/other.test.ts": "" }), ["tests/maple.test.ts"]);
});

test("a changed file chooses the tests that import it, also through other files and in a circle", () => {
  const entries = {
    "server/core/leaf.ts": `import { b } from "./branch.ts";`,
    "server/core/branch.ts": `import { a } from "./leaf.ts";`,
    "tests/world.ts": `export * from "../server/core/branch.ts";`,
    "tests/far.test.ts": `import { world } from "./world.ts";`,
    "tests/late.test.ts": `const { a } = await import("../server/core/leaf.ts");`,
    "tests/other.test.ts": `import "../server/core/other.ts";`,
  };
  assert.deepEqual(chosen(["server/core/leaf.ts"], entries), ["tests/far.test.ts", "tests/late.test.ts"]);
});

test("a deleted file still chooses the tests that name it", () => {
  assert.deepEqual(chosen(["server/gone.ts"], { "tests/maple.test.ts": `import "../server/gone.ts";` }), ["tests/maple.test.ts"]);
});

test("a program that a test starts, a file that it reads and a folder that it lists count too", () => {
  const entries = {
    "README.md": "",
    "docs/architecture.md": "",
    "web/App.vue": "",
    "tests/fakes/program.ts": "",
    "tests/fixtures/talk/maple.jsonl": "",
    "tests/document.test.ts": `read("docs/architecture.md")`,
    "tests/folder.test.ts": `new URL("../web/", import.meta.url)`,
    "tests/lines.test.ts": "new URL(`fixtures/talk/${name}.jsonl`, import.meta.url)",
    "tests/program.test.ts": `new URL("fakes/program.ts", import.meta.url)`,
    "tests/readme.test.ts": `new URL("../README.md", import.meta.url)`,
    "tests/root.test.ts": `new URL("../", import.meta.url); "/"; "./"`,
  };
  const pairs = [
    ["docs/architecture.md", "document"],
    ["web/App.vue", "folder"],
    ["tests/fixtures/talk/maple.jsonl", "lines"],
    ["tests/fakes/program.ts", "program"],
    ["README.md", "readme"],
  ] as const;
  pairs.forEach(([changed, name]) => assert.deepEqual(chosen([changed], entries), [`tests/${name}.test.ts`], changed));
});

const always = ["tests/imports.test.ts", "tests/schema.test.ts", "tests/terminal-colors.test.ts"];

test("the rules of the repository always run, and the one of the command only when the command changes", () => {
  [[], ["docs/guide.md"], ["server/core/leaf.ts"], ["tests/command-name.test.ts"]].forEach((changed) => assert.deepEqual(rulesFor(changed), always, changed.join()));
  assert.deepEqual(rulesFor(["docs/guide.md", "server/command/words.ts"]), [...always, "tests/command-name.test.ts"]);
});

test("a rule that the change reaches is left out of the choice, of the limit and of what is left to GitHub", () => {
  const rules = Object.fromEntries([...always, "tests/command-name.test.ts"].map((path) => [path, `import "../server/command/leaf.ts";`]));
  const near = { "server/command/leaf.ts": "", "tests/world.ts": `import "../server/command/leaf.ts";`, "tests/near.test.ts": `import "../server/command/leaf.ts";` };
  const atLimit = choose(["server/command/leaf.ts"], files({ ...near, ...rules, ...far(14) }));
  assert.deepEqual([atLimit.tests.length, atLimit.leftToGitHub], [15, 0]);
  assert.deepEqual(choose(["server/command/leaf.ts"], files({ ...near, ...rules, ...far(15) })), { tests: ["tests/near.test.ts"], leftToGitHub: 15, unreached: [] });
});

const isUntested = (changed: readonly string[], entries: Record<string, string> = {}) => choose(changed, files(entries)).isUntested === true;

test("a change that no test reaches is untested, unless it is code of the app, which is named, or needs no test", () => {
  assert.ok(isUntested([]));
  assert.ok(isUntested(["package.json"]));
  assert.ok(!isUntested(["server/core/leaf.ts"]));
  assert.ok(!isUntested(["docs/guide.md"]));
  assert.ok(!isUntested(["tests/schema.test.ts"], { "tests/schema.test.ts": "" }));
});

test("with more than 15 tests, only the changed ones and the direct ones run, and the others are counted", () => {
  const near = { "server/leaf.ts": "", "tests/world.ts": `import "../server/leaf.ts";`, "tests/near.test.ts": `import "../server/leaf.ts";`, "tests/changed.test.ts": "" };
  const changed = ["server/leaf.ts", "tests/changed.test.ts"];
  const atLimit = choose(changed, files({ ...near, ...far(13) }));
  assert.deepEqual([atLimit.tests.length, atLimit.leftToGitHub], [15, 0]);
  assert.deepEqual(choose(changed, files({ ...near, ...far(14) })), { tests: ["tests/changed.test.ts", "tests/near.test.ts"], leftToGitHub: 14, unreached: [] });
});

test("a changed file of code that no test reaches is named", () => {
  const entries = { "server/alone.ts": "", "server/used.ts": "", "docs/guide.md": "", "tests/imports.test.ts": "", "tests/maple.test.ts": `import "../server/used.ts";` };
  assert.deepEqual(choose(Object.keys(entries), files(entries)).unreached, ["server/alone.ts"]);
});

const none = (changed: readonly string[]) => choose(changed, files({})).hasNoTestToRun === true;

test("a change only in documents or in the tests of the page needs no test, and one with anything else does", () => {
  assert.ok(none(["page-tests/team.ts", "page-tests/page.spec.ts"]));
  assert.ok(none(["docs/guide.md", "README.md"]));
  assert.ok(!none([]));
  assert.ok(!none(["docs/guide.md", "server/core/leaf.ts"]));
  assert.ok(!none(["package.json"]));
});

test("a document that a test reads still chooses that test", () => {
  const choice = choose(["docs/guide.md"], files({ "docs/guide.md": "", "tests/guide.test.ts": `readFileSync("../docs/guide.md");` }));
  assert.deepEqual([choice.tests, choice.hasNoTestToRun], [["tests/guide.test.ts"], undefined]);
});
