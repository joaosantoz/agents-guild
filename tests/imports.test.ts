import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { posix } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { problemsIn, rulesFrom } from "./imports.ts";

const root = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const filesIn = (folder: string) => readdirSync(new URL(folder, root), { recursive: true, withFileTypes: true }).filter((entry) => !entry.isDirectory());
const rules = rulesFrom(read("docs/architecture.md"));
const adapters = ["adapters/hc", "adapters/workspaces", "adapters/harnesses", "adapters/claude", "adapters/antigravity", "adapters/git", "adapters/sqlite", "adapters/files", "adapters/ps", "adapters/checks", "adapters/macos", "adapters/desktop", "adapters/github"];
const arrows = [
  "web -> contract",
  "http -> contract",
  "command -> contract",
  "http -> security",
  "http -> core",
  "core -> core/ports",
  ...adapters.map((adapter) => `${adapter} -> core/ports`),
  "adapters/claude -> adapters/lines",
  "adapters/harnesses -> adapters/lines",
  "adapters/antigravity -> adapters/lines",
  "adapters/lines -> core/ports",
  "development -> main",
  "development -> http",
  "development -> security",
  "main -> http",
  "main -> core",
  ...adapters.map((adapter) => `main -> ${adapter}`),
];
const fileOf = (module: string) => ({ main: "server/main.ts", web: "web/file.ts", contract: "contract/file.ts", development: "development/file.ts" })[module] ?? `server/${module}/file.ts`;
const problems = (path: string, text: string) => problemsIn(new Map([[path, text]]), rules);
const importBetween = (from: string, to: string) => {
  const target = posix.relative(posix.dirname(fileOf(from)), fileOf(to));
  return problems(fileOf(from), `import { value } from "${target.startsWith(".") ? target : `./${target}`}";`);
};

test("the code follows the arrows of the architecture", () => {
  const paths = ["contract", "development", "server", "web"].flatMap((folder) => filesIn(folder).map(({ parentPath, name }) => posix.relative(fileURLToPath(root), posix.join(parentPath, name))));
  assert.ok(paths.includes("server/configuration.ts") && paths.includes("web/App.vue"));
  assert.deepEqual(problemsIn(new Map(paths.map((path) => [path, read(path)])), rules), []);
});

test("a harness doesn't import another one", () => {
  const folder = "server/adapters/harnesses/";
  const names = readdirSync(new URL(folder, root));
  assert.equal(names.length, 2);
  const others = names.flatMap((name) => filesIn(`${folder}${name}`).flatMap((file) => names.filter((other) => other !== name && read(`${folder}${name}/${file.name}`).includes(`"../${other}/`))));
  assert.deepEqual(others, []);
});

test("the diagram has the arrows that this test knows", () => {
  assert.deepEqual([...rules.arrows].toSorted(), arrows.toSorted());
});

test("a module imports another one only where there is an arrow", () => {
  const pairs = [...rules.modules].flatMap((from) => [...rules.modules].filter((to) => to !== from).map((to) => ({ from, to })));
  const accepted = pairs.filter(({ from, to }) => importBetween(from, to).length === 0).map(({ from, to }) => `${from} -> ${to}`);
  assert.equal(rules.modules.size, 23);
  assert.deepEqual(accepted.toSorted(), arrows.toSorted());
});

test("every way to import is checked", () => {
  const target = "../adapters/hc/file.ts";
  const ways = [
    `import "${target}";`,
    `import type { A } from "${target}";`,
    `export * from "${target}";`,
    `const a = await import("${target}");`,
    `type A = import("${target}").A;`,
    `const a = require("${target}");`,
  ];
  ways.forEach((way) => assert.deepEqual(problems("server/core/file.ts", way), ["server/core/file.ts: core can't import adapters/hc"], way));
  assert.deepEqual(problems("web/file.ts", `const a = import.meta.glob("../server/**/*.ts");`), ["web/file.ts: imports a name that is only known when it runs"]);
  assert.deepEqual(problems("server/core/file.ts", "const a = await import(name);"), ["server/core/file.ts: imports a name that is only known when it runs"]);
});

test("the scripts of a Vue file are checked", () => {
  const refused = ["web/File.vue: web can't import core"];
  assert.deepEqual(problems("web/File.vue", `<script setup lang="ts">import "../server/core/file.ts";</script>`), refused);
  assert.deepEqual(problems("web/File.vue", `<script lang="ts">import "../server/core/file.ts";</script>`), refused);
  assert.deepEqual(problems("web/File.vue", `<script lang="ts" src="../server/core/file.ts"></script>`), refused);
});

test("a package is imported only in its place of the table", () => {
  assert.deepEqual(problems("web/file.ts", `import "vue";`), []);
  assert.deepEqual(problems("web/terminals/file.ts", `import "@xterm/xterm/css/xterm.css";`), []);
  assert.deepEqual(problems("server/http/file.ts", `import "ws";`), []);
  assert.deepEqual(problems("server/adapters/hc/file.ts", `import "node-pty";`), []);
  assert.deepEqual(problems("web/agents/file.ts", `import "@xterm/xterm";`), ["web/agents/file.ts: web can't import the package @xterm/xterm"]);
  assert.deepEqual(problems("server/core/file.ts", `import "ws";`), ["server/core/file.ts: core can't import the package ws"]);
  assert.deepEqual(problems("web/file.ts", `import "lodash";`), ["web/file.ts: web can't import the package lodash"]);
});

test("Node stays out of the core, the contract and the page", () => {
  ["contract", "web", "core", "core/ports"].forEach((module) => assert.deepEqual(problems(fileOf(module), `import "node:fs";`), [`${fileOf(module)}: ${module} can't import node:fs`]));
  assert.deepEqual(problems("server/adapters/hc/file.ts", `import "node:child_process";`), []);
});

test("a file outside the modules is refused", () => {
  assert.deepEqual(problems("server/utilities.ts", ""), ["server/utilities.ts is in no module of the architecture"]);
  assert.deepEqual(problems("server/contract/file.ts", ""), ["server/contract/file.ts is in no module of the architecture"]);
  assert.deepEqual(problems("server/web/file.ts", ""), ["server/web/file.ts is in no module of the architecture"]);
  assert.deepEqual(problems("core/file.ts", ""), ["core/file.ts is in no module of the architecture"]);
  assert.deepEqual(problems("server/http/file.ts", `import "../../tests/file.ts";`), ["server/http/file.ts: http can't import ../../tests/file.ts"]);
});

test("a script with another ending is refused, and a file without code isn't", () => {
  ["mts", "cts", "tsx", "js", "mjs", "cjs", "jsx"].forEach((ending) => assert.deepEqual(problems(`server/core/file.${ending}`, ""), [`server/core/file.${ending} must end in .ts or .vue`]));
  assert.deepEqual(problems("server/utilities.mts", ""), ["server/utilities.mts must end in .ts or .vue"]);
  assert.deepEqual(problems("web/index.html", "<h1>Title</h1>"), []);
});
