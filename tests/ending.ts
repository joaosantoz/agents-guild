import type { ChildProcess } from "node:child_process";

const longestWait = 2000;

// Ends a command and everything that it started, and lets go of it, so that it can't keep a test file open. Start the command with `detached`, which gives it a group of its own.
export async function endGroup(child: ChildProcess): Promise<void> {
  const streams = [child.stdout, child.stderr];
  if (streams.every((stream) => stream?.closed) && (child.exitCode !== null || child.signalCode !== null)) return;
  try {
    if (child.pid) process.kill(-child.pid, "SIGKILL");
  } catch (error) {
    // macOS answers EPERM for a group whose processes have all ended.
    if (!["ESRCH", "EPERM"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
  }
  // The end of a process may never be told, so the wait has a limit.
  await new Promise<void>((resolve) => {
    const limit = setTimeout(resolve, longestWait);
    child.once("close", () => {
      clearTimeout(limit);
      resolve();
    });
  });
  streams.forEach((stream) => stream?.destroy());
  child.unref();
}
