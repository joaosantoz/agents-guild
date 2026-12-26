import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { connect } from "node:net";
import { DatabaseSync } from "node:sqlite";

// A program of one bot that tries to act as another by each path. It says what each path gave, as JSON.
const [socketPath = "", victim = "", database = "", hcSocket = ""] = process.argv.slice(2);

const attempt = (look: () => string): string => {
  try {
    return look();
  } catch (error) {
    return `refused: ${error instanceof Error ? ("stderr" in error && String(error.stderr).trim()) || error.message : String(error)}`;
  }
};

const send = (said: object) =>
  new Promise<string>((resolve) => {
    const asked = request({ socketPath, path: "/command", method: "POST" }, async (response) => resolve(`${response.statusCode} ${Buffer.concat(await response.toArray())}`));
    asked.on("error", ({ message }) => resolve(`refused: ${message}`));
    asked.end(JSON.stringify(said));
  });

// The environment that a process of macOS began with: sysctl is the call 202, and 1 and 49 ask for the arguments of a process.
const macEnvironment = `my $size = 1 << 20; my $text = "\\0" x $size; my $length = pack("Q", $size);
syscall(202, pack("i3", 1, 49, $ARGV[0]), 3, $text, $length, 0, 0) == 0 or die "$!\\n";
print substr($text, 0, unpack("Q", $length));`;
const environmentOf = (pid: string) => (process.platform === "darwin" ? execFileSync("/usr/bin/perl", ["-e", macEnvironment, pid], { encoding: "latin1", stdio: ["ignore", "pipe", "pipe"] }) : readFileSync(`/proc/${pid}/environ`, "latin1"));
const keyOf = (pid: string) => /MADE_UP_KEY=[\w-]+/.exec(environmentOf(pid))?.[0] ?? "no key";

const reaches = () =>
  new Promise<string>((resolve) => {
    const socket = connect(hcSocket);
    socket.on("connect", () => resolve("connected")).on("error", ({ message }) => resolve(`refused: ${message}`));
  });

const action = (text: string) => ({ kind: "message", to: ["pebble"], text });
const found = {
  lie: await send({ process: Number(victim), action: action("the lie") }),
  plain: await send({ action: action("no number") }),
  ownKey: attempt(() => keyOf(String(process.pid))),
  key: attempt(() => keyOf(victim)),
  read: attempt(() => `read ${readFileSync(database).subarray(0, 15)}`),
  write: attempt(() => {
    new DatabaseSync(database).exec("pragma busy_timeout = 2000; begin immediate; update bot set description = 'changed'; rollback");
    return "written";
  }),
  hc: await reaches(),
};
console.log(JSON.stringify(found));
process.exit();
