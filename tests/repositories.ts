import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

// A commit starts a maintenance that outlives it and writes under .git, also while a test reads or removes the folder. Every git of the tests that can commit begins with these.
export const withoutMaintenance = ["-c", "maintenance.auto=false", "-c", "gc.auto=0"] as const;

export function createRepository(folder: string, more: Readonly<Record<string, string>> = {}) {
  const path = `${folder}/repository`;
  mkdirSync(path);
  const environment = { PATH: process.env.PATH, HOME: folder, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", ...more };
  const git = (...options: readonly string[]) => execFileSync("git", [...withoutMaintenance, ...options], { cwd: path, env: environment, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "--quiet", "--initial-branch=main");
  writeFileSync(`${path}/file`, "example");
  git("add", "file");
  git("-c", "user.name=Example", "-c", "user.email=example@example.com", "commit", "--quiet", "--message=example", "--date=2026-01-01T00:00:00Z");
  return { path, git };
}
