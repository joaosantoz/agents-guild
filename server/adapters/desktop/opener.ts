import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import type { FileOpener, Opening } from "../../core/ports/file-opener.ts";

const run = promisify(execFile);
const longestWait = 10_000;
const longestStart = 3000;

type Environment = Readonly<Record<string, string | undefined>>;

export type MacOpenerOptions = { readonly open?: string; readonly xattr?: string; readonly timeLimit?: number };

// macOS keeps the choice of "Open with" in the first one, and an old alias keeps the file that it leads to in the second.
const leadElsewhere = ["com.apple.LaunchServices.OpenWith", "com.apple.ResourceFork"];

// A real path begins with "/", so it is never taken for an option.
export function createMacOpener({ open = "/usr/bin/open", xattr = "/usr/bin/xattr", timeLimit = longestWait }: MacOpenerOptions = {}): FileOpener {
  const asks = (program: string, path: string) => run(program, [path], { env: {}, cwd: "/", timeout: timeLimit, killSignal: "SIGKILL" }).then(({ stdout }) => stdout, () => null);
  return {
    open: async (path) => {
      const names = await asks(xattr, path);
      if (names === null) return "refused";
      if (names.split("\n").some((name) => leadElsewhere.includes(name))) return "ownProgram";
      return (await asks(open, path)) === null ? "refused" : "opened";
    },
  };
}

// What a program needs to find the screen and the choices of the user.
const ofScreen = ["PATH", "HOME", "LANG", "DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY", "DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR", "XDG_CURRENT_DESKTOP", "XDG_SESSION_TYPE", "XDG_CONFIG_HOME", "XDG_CONFIG_DIRS", "XDG_DATA_HOME", "XDG_DATA_DIRS", "DESKTOP_SESSION"];

export type LinuxOpenerOptions = { readonly environment: Environment; readonly open?: string; readonly startLimit?: number };

export function createLinuxOpener({ environment, open = "/usr/bin/xdg-open", startLimit = longestStart }: LinuxOpenerOptions): FileOpener {
  const env = Object.fromEntries(ofScreen.map((name) => [name, environment[name]]));
  return {
    open: (path) => {
      const { promise, resolve } = Promise.withResolvers<Opening>();
      const child = spawn(open, [path], { env, cwd: "/", detached: true, stdio: "ignore" });
      // xdg-open can stay until the user closes the program, so it isn't ended here.
      const timer = setTimeout(() => resolve("opened"), startLimit);
      child.once("error", () => resolve("refused")).once("exit", (code) => resolve(code === 0 ? "opened" : "refused"));
      child.unref();
      return promise.finally(() => clearTimeout(timer));
    },
  };
}

// Null when the file would open where the user doesn't see it. A server started through SSH is in another computer.
export function fileOpenerOf(platform: NodeJS.Platform, environment: Environment): FileOpener | null {
  if (environment["SSH_CONNECTION"]) return null;
  if (platform === "darwin") return createMacOpener();
  return platform === "linux" && (environment["DISPLAY"] || environment["WAYLAND_DISPLAY"]) ? createLinuxOpener({ environment }) : null;
}
