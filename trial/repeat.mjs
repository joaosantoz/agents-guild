// Repeats the command without any test, three at a time, until one takes over 40 s, and then says what each process was waiting for.
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const root = process.cwd();
const end = Date.now() + Number(process.argv[2]) * 1000;
const reports = join(root, "trial/reports"); mkdirSync(reports, { recursive: true });
const times = []; let hung = false; let alive = 0;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
function place() {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "agents-guild-changed-")));
  const write = (path, text) => { mkdirSync(join(folder, path, ".."), { recursive: true }); writeFileSync(join(folder, path), text); };
  const git = (...words) => execFileSync("git", ["-c", "user.name=maple", "-c", "user.email=maple@example.com", "-c", "commit.gpgsign=false", ...words], { cwd: folder, stdio: "ignore" });
  ["scripts/changed.ts", "scripts/changed", "package.json", "tsconfig.json", "web/tsconfig.json", ".oxlintrc.json", "vite.config.ts"].forEach((path) => cpSync(join(root, path), join(folder, path), { recursive: true }));
  symlinkSync(join(root, "node_modules"), join(folder, "node_modules"));
  write(".gitignore", "node_modules\ndist\n.local\n"); write("web/index.html", "<title>Page</title>\n"); write("web/page.ts", "export const page = 1;\n"); write("server/value.ts", "export const value = 1;\n");
  write("tests/value.test.ts", 'import test from "node:test";\nimport { value } from "../server/value.ts";\ntest("maple", () => void value);\n');
  git("init", "--quiet"); git("add", "."); git("commit", "--quiet", "--message=first"); git("update-ref", "refs/remotes/origin/main", "HEAD");
  return folder;
}
const table = () => execFileSync("ps", ["-axo", "pid,ppid,stat,etime,command"], { encoding: "utf8" }).split("\n").map((line) => line.trim());
function family(pid) {
  const rows = table().map((line) => [Number(line.split(/\s+/)[0]), Number(line.split(/\s+/)[1]), line]);
  const of = (id) => [id, ...rows.filter(([, parent]) => parent === id).flatMap(([child]) => of(child))];
  const ids = of(pid); return rows.filter(([id]) => ids.includes(id));
}
async function one() {
  while (Date.now() < end && !hung) {
    const folder = place(); const began = Date.now();
    const child = spawn(process.execPath, [join(folder, "scripts/changed.ts")], { cwd: folder, stdio: ["ignore", "pipe", "pipe"], env: process.argv[3] === "plain" ? process.env : { ...process.env, NODE_OPTIONS: `--report-on-signal --report-signal=SIGUSR2 --report-directory=${reports} --report-exclude-network` } });
    let answer = ""; [child.stdout, child.stderr].forEach((stream) => stream.on("data", (data) => void (answer += data)));
    const closed = new Promise((done) => child.on("close", done));
    // As the test does at its limit, it deletes the folder while the command still runs.
    const at = Math.round(Math.random() * 18_000); await Promise.race([closed, sleep(at)]);
    const wasAlive = child.exitCode === null && child.signalCode === null; if (wasAlive) { alive += 1; try { rmSync(folder, { recursive: true }); } catch (error) { console.log(`delete at ${at}: ${error.code} ${error.message.slice(0, 160)}`); } }
    const ended = await Promise.race([closed.then(() => true), sleep(40_000).then(() => false)]);
    times.push(Date.now() - began);
    if (!ended) {
      hung = true; const rows = family(child.pid);
      console.log(`HUNG after ${times.length} runs, deleted at ${at}, exit ${child.exitCode} ${child.signalCode}, answer ${JSON.stringify(answer)}, output ${existsSync(join(folder, ".local/changed.txt")) ? JSON.stringify(readFileSync(join(folder, ".local/changed.txt"), "utf8").slice(-600)) : "none"}\n${rows.map(([, , line]) => line.slice(0, 220)).join("\n")}`);
      for (const [pid] of rows) { try { console.log(execFileSync("sample", [String(pid), "1"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).slice(0, 5000)); } catch (error) { console.log(`sample ${pid}: ${error.message.slice(0, 100)}`); } }
      for (const [pid] of rows) { try { console.log(execFileSync("lsof", ["-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter((line) => !/ (txt|cwd) /.test(line)).join("\n").slice(0, 3000)); } catch {} }
      if (process.argv[3] !== "plain") for (const [pid] of rows) { try { process.kill(pid, "SIGUSR2"); } catch {} }
      await sleep(4000);
      for (const name of readdirSync(reports)) { const { header, javascriptStack, libuv } = JSON.parse(readFileSync(join(reports, name), "utf8")); console.log(JSON.stringify({ pid: header.processId, command: header.commandLine.slice(1, 4), stack: javascriptStack?.stack?.slice(0, 8), libuv: libuv.filter((each) => each.is_active) })); }
      for (const [pid] of rows.reverse()) { try { process.kill(pid, "SIGKILL"); } catch {} }
    }
    await closed; rmSync(folder, { recursive: true, force: true });
  }
}
await Promise.all([one(), one(), one(), one(), one()]);
times.sort((a, b) => a - b);
console.log(`${times.length} runs, ${alive} deleted while alive, median ${times[times.length >> 1]} ms, slowest ${times.slice(-5).join(" ")} ms, ${hung ? "one hung" : "none hung"}`);
