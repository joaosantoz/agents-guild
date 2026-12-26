import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";

export type Child = {
  readonly port: () => number | null;
  readonly restart: () => Promise<void>;
  readonly stop: () => Promise<void>;
};

type ChildOptions = {
  readonly file: string;
  readonly configuration: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly token: string;
  readonly onNewToken: (token: string) => void;
  readonly longestStop: number;
  readonly tell: (text: string) => void;
};

const hasEnded = ({ exitCode, signalCode }: ChildProcess) => exitCode !== null || signalCode !== null;

export function followChild({ file, configuration, environment, token: firstToken, onNewToken, longestStop, tell }: ChildOptions): Child {
  let token = firstToken;
  let current: ChildProcess | null = null;
  let port: number | null = null;
  let restarting: Promise<void> | null = null;
  let isAskedAgain = false;
  let isStopped = false;

  function open(): void {
    const child = fork(file, [configuration], { env: environment, stdio: ["ignore", "inherit", "inherit", "ipc"] });
    current = child;
    child.on("error", (error) => tell(`The server didn't start: ${error.message}`));
    // The server says its port as a number and a new token as a text. The next server needs that token, also when this one is already stopping.
    child.on("message", (said) => {
      if (typeof said === "string") {
        token = said;
        onNewToken(said);
        return;
      }
      if (current === child) port = Number(said);
    });
    child.once("exit", () => {
      if (current !== child) return;
      current = null;
      port = null;
      tell("The server stopped. It starts again when a file of server/ or contract/ changes.");
    });
    child.send(token, () => undefined);
  }

  async function close(): Promise<void> {
    const child = current;
    current = null;
    port = null;
    if (!child || hasEnded(child)) return;
    const ended = once(child, "exit");
    const timer = setTimeout(() => {
      tell(`The server didn't stop in ${longestStop / 1000} seconds and was ended. A message that it was sending can be left as not confirmed.`);
      child.kill("SIGKILL");
    }, longestStop);
    child.kill("SIGTERM");
    await ended;
    clearTimeout(timer);
  }

  async function restartUntilQuiet(): Promise<void> {
    do {
      isAskedAgain = false;
      await close();
      if (!isStopped && !isAskedAgain) open();
    } while (isAskedAgain);
    restarting = null;
  }

  return {
    port: () => port,
    restart: async () => {
      isAskedAgain = true;
      await (restarting ??= restartUntilQuiet());
    },
    stop: async () => {
      isStopped = true;
      isAskedAgain = false;
      await restarting;
      await close();
    },
  };
}
