import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";

// Temporary: it counts how often the removal of a folder meets a git that a commit left in the background.
const quiet = ["-c", "maintenance.auto=false", "-c", "gc.auto=0"];

function commitIn(options: readonly string[]): string {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "agents-guild-probe-")));
  const git = (...words: readonly string[]) => execFileSync("git", [...options, "-c", "user.name=maple", "-c", "user.email=maple@example.com", ...words], { cwd: join(folder, "repository"), env: { PATH: process.env["PATH"], HOME: folder, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } });
  mkdirSync(join(folder, "repository"));
  git("init", "--quiet");
  writeFileSync(join(folder, "repository", "file"), "example");
  git("add", "file");
  git("commit", "--quiet", "--message=example");
  return folder;
}

const isMaintenanceAlive = () => execFileSync("ps", ["-A", "-ww", "-o", "args="], { encoding: "utf8" }).split("\n").some((line) => /git.* maintenance run/.test(line));

for (const [name, options] of [["on", []], ["off", quiet]] as const) {
  test(`removal at once, maintenance ${name}`, async () => {
    const codes: unknown[] = [];
    for (let round = 0; round < 60; round += 1) {
      const folder = commitIn(options);
      try {
        rmSync(folder, { recursive: true, force: true });
      } catch (error) {
        codes.push((error as NodeJS.ErrnoException).code);
        await wait(300);
        rmSync(folder, { recursive: true, force: true });
      }
    }
    assert.deepEqual(codes, []);
  });

  test(`alive after the commit, maintenance ${name}`, async () => {
    let alive = 0;
    for (let round = 0; round < 60; round += 1) {
      const folder = commitIn(options);
      if (isMaintenanceAlive()) alive += 1;
      await wait(100);
      rmSync(folder, { recursive: true, force: true });
    }
    assert.equal(alive, 0);
  });
}
