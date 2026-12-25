import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { parseConfiguration } from "../server/configuration.ts";

test("the configuration that the README gives to try a team is read by the server", async () => {
  const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
  const [, section = ""] = /\n## Trying a team with Claude Code\n([\s\S]*?)\n## /.exec(readme) ?? [];
  const [, written = ""] = /<<EOF\n([\s\S]*?)\nEOF\n/.exec(section) ?? [];
  const { agents, team, coder } = parseConfiguration(JSON.parse(written.replaceAll("$HOME", "/Users/me")));
  assert.deepEqual([agents, team, coder], [{ claude: ["claude"] }, { folder: "/Users/me/guild-trial/team", user: null, answersPermissions: false, keepsAwake: true }, null]);
});
