import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { configurationAt, parseConfiguration } from "../server/configuration.ts";
import { temporaryFolder } from "./team-folders.ts";

test("the configuration that the README gives to try a team is read by the server", async () => {
  const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
  const [, section = ""] = /\n## Trying a team with Claude Code\n([\s\S]*?)\n## /.exec(readme) ?? [];
  const [, written = ""] = /<<EOF\n([\s\S]*?)\nEOF\n/.exec(section) ?? [];
  const { agents, team, coder } = parseConfiguration(JSON.parse(written.replaceAll("$HOME", "/Users/me")));
  assert.deepEqual([agents, team, coder], [{ claude: ["claude"] }, { folder: "/Users/me/guild-trial/team", user: null, answersPermissions: false, answersQuestions: false, keepsAwake: true }, null]);
});

async function sharingIn(home: string) {
  const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
  const [, section = ""] = /\n### Sharing the configuration between computers\n([\s\S]*?)\n### /.exec(readme) ?? [];
  const [, script = ""] = /```sh\n([\s\S]*?)```/.exec(section) ?? [];
  assert.ok(script.includes("config.local.json"));
  const [repository, folder] = [join(home, "dotfiles/agents-guild"), join(home, ".config/agents-guild")];
  mkdirSync(repository, { recursive: true });
  const shared = join(repository, "config.json");
  writeFileSync(shared, JSON.stringify({ agents: { claude: ["claude"] }, team: { folder: "/none", user: "zoe" } }));
  const share = () => spawnSync("/bin/sh", ["-c", `umask 002\n${script}`], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", HOME: home } });
  return { share, shared, folder, file: join(folder, "config.json"), local: join(folder, "config.local.json") };
}

test("the script of the README that shares the configuration gives the same result twice", async (context) => {
  const home = temporaryFolder(context);
  const { share, shared, file, local } = await sharingIn(home);
  const result = async () => {
    const { status, stderr } = share();
    assert.deepEqual([status, stderr], [0, ""]);
    return [readlinkSync(file), readFileSync(local, "utf8"), await configurationAt(file).then(({ configuration, files }) => ({ configuration, files }))] as const;
  };
  const first = await result();
  assert.deepEqual(await result(), first);
  assert.equal(first[0], shared);
  assert.deepEqual(first[2].files, [file, local]);
  assert.deepEqual(first[2].configuration.team, { folder: `${home}/agents-guild-team`, user: "zoe", answersPermissions: false, answersQuestions: false, keepsAwake: true });
  writeFileSync(local, JSON.stringify({ port: 6000 }));
  assert.equal((await result())[2].configuration.port, 6000);
});

test("the script of the README leaves a file that is already there, and does nothing without the repository", async (context) => {
  const { share, shared, folder, file, local } = await sharingIn(temporaryFolder(context));
  mkdirSync(folder, { recursive: true });
  chmodSync(folder, 0o775);
  writeFileSync(file, "mine");
  const refused = share();
  assert.deepEqual([refused.status, readFileSync(file, "utf8"), existsSync(local)], [1, "mine", false]);
  assert.match(refused.stderr, /is a file and not a link/);
  rmSync(folder, { recursive: true });
  rmSync(shared);
  assert.deepEqual([share().status, existsSync(folder)], [1, false]);
});
