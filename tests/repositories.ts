import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

export function createRepository(folder: string) {
  const path = `${folder}/repository`;
  mkdirSync(path);
  const environment = { PATH: process.env.PATH, HOME: folder, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
  const git = (...options: readonly string[]) => execFileSync("git", options, { cwd: path, env: environment, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "--quiet", "--initial-branch=main");
  writeFileSync(`${path}/file`, "example");
  git("add", "file");
  git("-c", "user.name=Example", "-c", "user.email=example@example.com", "commit", "--quiet", "--message=example", "--date=2026-01-01T00:00:00Z");
  return { path, git };
}
