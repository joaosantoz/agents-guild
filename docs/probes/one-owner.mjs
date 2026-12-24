import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

function own(folder) {
  const lock = new DatabaseSync(join(folder, "owner.db"), { timeout: 0 });
  lock.exec("pragma journal_mode = delete; begin immediate");
  return lock;
}

if (process.argv[2]) {
  try { own(process.argv[2]); console.log("owner"); setInterval(() => {}, 1000); }
  catch (error) { console.log(`refused: ${error.message}`); process.exit(1); }
} else {
  const folder = mkdtempSync(join(tmpdir(), "owner-"));
  const server = () => new Promise((resolve) => { const child = spawn(process.execPath, [import.meta.filename, folder]); child.stdout.once("data", (text) => resolve({ child, text: String(text).trim() })); });
  const first = await server(); console.log(`first server: ${first.text}`);
  console.log(`second server, while the first is live: ${(await server()).text}`);
  const ended = new Promise((resolve) => first.child.on("exit", resolve)); first.child.kill("SIGKILL"); await ended;
  const third = await server(); console.log(`server after kill -9 of the first: ${third.text}`);
  const both = (third.child.kill("SIGKILL"), await new Promise((resolve) => third.child.on("exit", resolve)), await Promise.all([server(), server(), server(), server()]));
  console.log(`four servers at the same time: ${both.filter(({ text }) => text === "owner").length} owner`);
  both.forEach(({ child }) => child.kill("SIGKILL")); rmSync(folder, { recursive: true });
}
