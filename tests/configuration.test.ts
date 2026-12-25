import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ConfigurationError, parseConfiguration, readConfiguration } from "../server/configuration.ts";

const repository = { name: "example", path: "/home/me/example", worktreeRoot: "/home/me/worktrees", defaultBase: "origin/main" };
const smallest = { agents: { droid: ["droid"] } };
const refuses = (changes: object, field: string) => {
  assert.throws(
    () => parseConfiguration({ ...smallest, ...changes }),
    (error) => error instanceof ConfigurationError && error.field === field && error.message.startsWith(`${field}: `),
    `${field} in ${JSON.stringify(changes)}`,
  );
};

test("the smallest configuration receives the default values", () => {
  assert.deepEqual(parseConfiguration(smallest), { port: 4317, allowedOrigins: ["http://127.0.0.1:4317"], hc: "hc", coder: null, agents: { droid: ["droid"] }, repositories: [], team: null });
  assert.deepEqual(parseConfiguration({ ...smallest, port: 5000 }).allowedOrigins, ["http://127.0.0.1:5000"]);
});

test("the example of the README is valid, and every value is kept", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const example: unknown = JSON.parse(readme.split("```json\n")[1]?.split("```")[0] ?? "");
  assert.deepEqual(parseConfiguration(example), example);
});

test("an invalid value is refused with the name of the field", () => {
  [0, 65536, 1.5, "4317"].forEach((port) => refuses({ port }, "port"));
  refuses({ hc: "" }, "hc");
  ["port", "allowedOrigins", "hc", "coder", "agents", "repositories", "team"].forEach((field) => refuses({ [field]: null }, field));
  refuses({ allowedOrigins: [] }, "allowedOrigins");
  refuses({ allowedOrigins: "http://127.0.0.1:4317" }, "allowedOrigins");
  ["https://example.com/", "https://example.com/page", "ftp://example.com", "example.com", "*"].forEach((origin) => refuses({ allowedOrigins: ["http://127.0.0.1:4317", origin] }, "allowedOrigins[1]"));
  refuses({ coder: "coder" }, "coder");
  refuses({ coder: {} }, "coder.url");
  refuses({ coder: { url: "https://name:secret@example.com" } }, "coder.url");
  refuses({ coder: { url: "https://example.com", command: 1 } }, "coder.command");
  [undefined, {}, []].forEach((agents) => refuses({ agents }, "agents"));
  refuses({ agents: { droid: "droid" } }, "agents.droid");
  refuses({ agents: { droid: [] } }, "agents.droid");
  refuses({ agents: { devin: ["devin", 1] } }, "agents.devin[1]");
  refuses({ repositories: {} }, "repositories");
  refuses({ team: {} }, "team.folder");
  refuses({ team: { folder: "team" } }, "team.folder");
  refuses({ team: { folder: "/home/me/team", name: "one" } }, "team.name");
  ["yes", 1, null].forEach((answersPermissions) => refuses({ team: { folder: "/home/me/team", answersPermissions } }, "team.answersPermissions"));
  ["yes", 0, null].forEach((keepsAwake) => refuses({ team: { folder: "/home/me/team", keepsAwake } }, "team.keepsAwake"));
  ["", "two words", "user", "everyone", 1].forEach((user) => refuses({ team: { folder: "/home/me/team", user } }, "team.user"));
  refuses({ repositories: [repository, "example"] }, "repositories[1]");
  refuses({ repositories: [{ ...repository, name: " " }] }, "repositories[0].name");
  refuses({ repositories: [{ ...repository, path: "~/example" }] }, "repositories[0].path");
  refuses({ repositories: [{ ...repository, worktreeRoot: "worktrees" }] }, "repositories[0].worktreeRoot");
  ["--all", "origin/main now", ""].forEach((defaultBase) => refuses({ repositories: [{ ...repository, defaultBase }] }, "repositories[0].defaultBase"));
  refuses({ repositories: [repository, repository] }, "repositories[1].name");
});

test("a field that doesn't exist is refused by its name", () => {
  refuses({ prot: 4317 }, "prot");
  refuses({ coder: { url: "https://example.com", path: "coder" } }, "coder.path");
  refuses({ repositories: [{ ...repository, base: "main" }] }, "repositories[0].base");
});

test("the file is read, and one that isn't an object in JSON is refused", async (context) => {
  const folder = await mkdtemp(join(tmpdir(), "agents-guild-"));
  context.after(() => rm(folder, { recursive: true }));
  const path = join(folder, "config.json");
  await writeFile(path, JSON.stringify(smallest));
  assert.deepEqual((await readConfiguration(path)).agents, smallest.agents);
  for (const text of ["{", "[]", "null"]) {
    await writeFile(path, text);
    await assert.rejects(readConfiguration(path), { name: "ConfigurationError", field: "configuration" });
  }
});
