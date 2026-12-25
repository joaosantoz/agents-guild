import type { ChildProcess } from "node:child_process";

// Ends a command and everything that it started. It has to be started with `detached`, which gives it a group of its own.
export async function endGroup(child: ChildProcess): Promise<void> {
  const closed = child.stdout?.closed && child.stderr?.closed ? null : new Promise((resolve) => child.once("close", resolve));
  try {
    if (child.pid) process.kill(-child.pid, "SIGKILL");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
  await closed;
}
