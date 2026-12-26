import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import test from "node:test";
import { createFiles } from "../server/adapters/files/files.ts";
import { largeMemoryBytes, memoryOf } from "../server/core/team/bot-memory.ts";
import { botMemoryRoute } from "../server/http/bot-memory.ts";
import { memoryOfBot, memoryText } from "../web/team/memory.ts";
import { temporaryFolder } from "./team-folders.ts";

const secret = "a text that nobody may see";
const sizesOf = (...sizes: number[]) => ({ size: async () => ({ kind: "sized" as const, bytes: sizes.shift() ?? 0 }) });

test("the sizes are the ones of the files, also when one is missing or is a link out of the folder", async (context) => {
  const root = temporaryFolder(context);
  const folder = `${root}/maple`;
  mkdirSync(folder);
  const files = createFiles();
  writeFileSync(`${folder}/AGENTS.md`, secret);
  assert.deepEqual(await memoryOf(files, folder), { files: [{ name: "AGENTS.md", kind: "sized", bytes: secret.length }, { name: "MEMORY.md", kind: "missing" }], isLarge: false });
  writeFileSync(`${root}/outside`, "x");
  symlinkSync(`${root}/outside`, `${folder}/MEMORY.md`);
  assert.deepEqual((await memoryOf(files, folder)).files[1], { name: "MEMORY.md", kind: "unknown" });
});

test("the two files together are large from 25 KB on", async () => {
  assert.deepEqual([(await memoryOf(sizesOf(largeMemoryBytes - 2, 1), "/folder")).isLarge, (await memoryOf(sizesOf(largeMemoryBytes - 1, 1), "/folder")).isLarge, largeMemoryBytes], [false, true, 25_600]);
});

test("the route answers only the sizes of a bot of the team", async (context) => {
  const folder = temporaryFolder(context);
  writeFileSync(`${folder}/MEMORY.md`, secret);
  const route = botMemoryRoute(createFiles(), () => [{ id: 7, folder }]);
  const ask = (id: string) => route.answer({ parameters: { id }, query: new URLSearchParams(), body: undefined });
  const answer = await ask("7");
  assert.equal(answer.status, 200);
  assert.doesNotMatch(JSON.stringify(answer.body), new RegExp(secret));
  assert.deepEqual([(await ask("8")).status, (await ask("x")).status], [404, 404]);
});

test("the line of the profile has each size, and a word when the memory is large", () => {
  const files = [{ name: "AGENTS.md", kind: "sized", bytes: 1 }, { name: "MEMORY.md", kind: "missing" }] as const;
  assert.equal(memoryText({ files, isLarge: false }), "AGENTS.md 1 KB, MEMORY.md none");
  assert.equal(memoryText({ files: [files[0], { name: "MEMORY.md", kind: "unknown" }], isLarge: true }), "AGENTS.md 1 KB, MEMORY.md not known. Large");
});

test("a size is rounded down, and a file with a few bytes isn't empty", () => {
  const textOf = (bytes: number) => memoryText({ files: [{ name: "MEMORY.md", kind: "sized", bytes }], isLarge: false });
  assert.deepEqual([0, 1, 25_599, 25_600].map(textOf), ["MEMORY.md 0 KB", "MEMORY.md 1 KB", "MEMORY.md 24 KB", "MEMORY.md 25 KB"]);
});

test("a server that doesn't answer leaves the line out", async () => {
  assert.equal(await memoryOfBot(async () => new Response(null, { status: 404 }), 1), null);
  assert.equal(await memoryOfBot(async () => Promise.reject(new Error("offline")), 1), null);
});
