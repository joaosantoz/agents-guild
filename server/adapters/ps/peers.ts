import { spawn } from "node:child_process";
import type { Socket } from "node:net";
import { text } from "node:stream/consumers";
import type { Peers } from "../../core/ports/peers.ts";

export type PeersOptions = {
  readonly perl?: string;
  readonly timeLimitMilliseconds?: number;
  readonly most?: number;
  readonly platform?: NodeJS.Platform;
};

type Process = { readonly parent: number; readonly startedAtMilliseconds: number };

// LOCAL_PEERPID of macOS, which is the last process that used that side, and SO_PEERCRED of Linux, which begins with the number of the process.
const optionOf = (platform: NodeJS.Platform) => (platform === "darwin" ? ["0", "2"] : ["1", "17"]);

// perl becomes ps, so the number and the list come together, and the list has the start of this same process.
const script = `my $peer = getsockopt(STDIN, $ARGV[0], $ARGV[1]) or exit 1;
$| = 1;
print unpack("i", $peer), "\\n";
open(STDIN, "<", "/dev/null");
%ENV = (LC_ALL => "C", TZ => "UTC");
exec("/bin/ps", "-A", "-o", "pid=,ppid=,lstart=") or exit 1;`;

function processesIn(lines: readonly string[]): ReadonlyMap<number, Process> {
  return new Map(
    lines.map((line) => {
      const [process, parent, ...start] = line.trim().split(/\s+/);
      return [Number(process), { parent: Number(parent), startedAtMilliseconds: Date.parse(`${start.join(" ")} UTC`) }];
    }),
  );
}

// "asker" is the process that wrote the list. It began after the connection arrived, by the time that this one waited.
export function lineIn(output: string, asker: number, waitedMilliseconds: number): readonly number[] {
  const [first = "", ...lines] = output.split("\n");
  const processes = processesIn(lines);
  const asked = processes.get(asker);
  if (!/^[1-9]\d*$/.test(first) || !asked) throw new Error("The system didn't say who opened the connection");
  const peer = Number(first);
  // ps gives whole seconds. What began after the connection only received the number of the process that opened it.
  const arrivedBefore = asked.startedAtMilliseconds + 1000 - waitedMilliseconds;
  if (!(Number(processes.get(peer)?.startedAtMilliseconds) < arrivedBefore)) return [];
  const line: number[] = [];
  let next: number | undefined = peer;
  while (next !== undefined && next > 1 && processes.has(next) && !line.includes(next)) {
    line.push(next);
    next = processes.get(next)?.parent;
  }
  return line;
}

export function createPeers({ perl = "/usr/bin/perl", timeLimitMilliseconds = 5000, most = 4, platform = process.platform }: PeersOptions = {}): Peers<Socket> {
  const waiting: (() => void)[] = [];
  let running = 0;

  async function ask(connection: Socket, arrivedAt: number): Promise<readonly number[]> {
    if (connection.destroyed) throw new Error("The connection closed");
    const waited = performance.now() - arrivedAt;
    if (waited >= timeLimitMilliseconds) throw new Error("Too many connections wait");
    const child = spawn(perl, ["-e", script, ...optionOf(platform)], { env: {}, stdio: [connection, "pipe", "ignore"], timeout: Math.ceil(timeLimitMilliseconds - waited), killSignal: "SIGKILL" });
    // Node stops reading a connection that it gives to another program, and makes the server wait for whoever is slow to read it. No public function of Node undoes the second.
    const { _handle: handle } = connection as unknown as { readonly _handle: { readonly setBlocking: (isBlocking: boolean) => void } };
    handle.setBlocking(false);
    connection.resume();
    const [output] = await Promise.all([text(child.stdout), new Promise<void>((resolve, reject) => child.once("error", reject).once("close", (code) => (code === 0 ? resolve() : reject(new Error("The system didn't answer")))))]);
    return lineIn(output, child.pid ?? 0, waited);
  }

  return {
    lineOf: async (connection) => {
      const arrivedAt = performance.now();
      if (running >= most) await new Promise<void>((resolve) => void waiting.push(resolve));
      else running += 1;
      try {
        return await ask(connection, arrivedAt);
      } finally {
        const next = waiting.shift();
        if (next) next();
        if (!next) running -= 1;
      }
    },
  };
}
