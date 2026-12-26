import { type ChildProcess, execFile } from "node:child_process";
import type { Machines, TurnReport, Workspace, WorkspaceList } from "../../core/ports/machines.ts";

export type CoderOptions = {
  readonly url: string;
  readonly command: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly timeoutMilliseconds: number;
  readonly turnTimeoutMilliseconds: number;
};

type Fields = Readonly<Record<string, unknown>>;
type CoderAnswer = { readonly kind: "answered"; readonly value: unknown } | { readonly kind: "failed" | "ended" | "notStarted" };
type Run = (options: readonly string[], timeoutMilliseconds: number) => Promise<{ readonly kind: "finished"; readonly output: string } | { readonly kind: "failed" | "ended" | "notStarted" }>;

const statesByBuild = new Map<unknown, Workspace["state"]>([
  ["starting", "starting"],
  ["running", "running"],
  ["stopping", "stopping"],
  ["stopped", "stopped"],
  ["failed", "failed"],
  ["deleting", "deleting"],
  ["deleted", "deleting"],
]);

const statesByTransition = new Map<unknown, Workspace["state"]>([
  ["start", "starting"],
  ["stop", "stopping"],
  ["delete", "deleting"],
]);

const workspaceName = /^[A-Za-z0-9][A-Za-z0-9-]*$/;
const reports = { finished: "accepted", failed: "failed", ended: "unconfirmed", notStarted: "notStarted" } as const;

const fieldsOf = (value: unknown): Fields => (typeof value === "object" && value !== null ? { ...value } : {});

function answerOf(text: string): CoderAnswer {
  try {
    return { kind: "answered", value: JSON.parse(text) };
  } catch {
    return { kind: "failed" };
  }
}

function createRunner({ command, environment }: CoderOptions): { readonly run: Run; readonly stop: () => void } {
  const running = new Set<ChildProcess>();
  let isStopped = false;

  const run: Run = (options, timeoutMilliseconds) => new Promise((resolve) => {
    if (isStopped) return resolve({ kind: "notStarted" });
    const child = execFile(command, options, { env: environment, timeout: timeoutMilliseconds, killSignal: "SIGKILL", maxBuffer: 16 * 1024 * 1024 }, (error, output) => {
      running.delete(child);
      if (!error) return resolve({ kind: "finished", output });
      if (child.pid === undefined) return resolve({ kind: "notStarted" });
      return resolve({ kind: typeof error.code === "number" ? "failed" : "ended" });
    });
    running.add(child);
    child.stdin?.on("error", () => undefined);
    child.stdin?.end();
  });

  const stop = () => {
    isStopped = true;
    running.forEach((child) => child.kill("SIGKILL"));
  };
  return { run, stop };
}

function originOf(value: unknown): string | null {
  const { url } = fieldsOf(Array.isArray(value) ? value[0] : value);
  return typeof url === "string" && URL.canParse(url) ? new URL(url).origin : null;
}

function stateOf(build: Fields): Workspace["state"] {
  const states = build.status === "pending" ? statesByTransition.get(build.transition) : statesByBuild.get(build.status);
  return states ?? "unknown";
}

function timeOf(value: unknown): number | null {
  const time = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isNaN(time) ? null : time;
}

function workspaceOf(value: unknown): Workspace | null {
  const { name, template_name: template, latest_build: build, deleting_at: deletion } = fieldsOf(value);
  if (typeof name !== "string" || !name) return null;
  return { name, machine: `coder.${name}`, template: typeof template === "string" ? template : "", state: stateOf(fieldsOf(build)), deletionAtMilliseconds: timeOf(deletion) };
}

function workspacesOf(value: unknown): readonly Workspace[] | null {
  if (!Array.isArray(value)) return null;
  const workspaces = value.flatMap((item) => workspaceOf(item) ?? []);
  return workspaces.length === value.length ? workspaces : null;
}

const unavailable = (instruction: string): WorkspaceList => ({ kind: "unavailable", instruction });
const notStarted = unavailable("The command of Coder didn't start. Check coder.command in the configuration.");

export function createMachines(options: CoderOptions): Machines {
  const { run, stop } = createRunner(options);
  const login = `coder login ${options.url}`;
  let isLoginChecked = false;

  async function read(...words: readonly string[]): Promise<CoderAnswer> {
    const result = await run([...words, "--output", "json"], options.timeoutMilliseconds);
    return result.kind === "finished" ? answerOf(result.output) : result;
  }

  async function turn(workspace: string, command: string, ...flags: readonly string[]): Promise<TurnReport> {
    if (!workspaceName.test(workspace)) return "failed";
    const { kind } = await run([command, workspace, "--yes", ...flags], options.turnTimeoutMilliseconds);
    return reports[kind];
  }

  async function problemWithLogin(): Promise<WorkspaceList | null> {
    const answer = await read("whoami");
    if (answer.kind === "notStarted") return notStarted;
    const origin = answer.kind === "answered" ? originOf(answer.value) : null;
    if (origin === null) return unavailable(`Coder didn't confirm the login. Run: ${login}`);
    return origin === options.url ? null : unavailable(`The command of Coder uses another address. Run: ${login}`);
  }

  async function listWith(problem: WorkspaceList | null): Promise<WorkspaceList> {
    isLoginChecked = problem === null;
    if (problem) return problem;
    const answer = await read("list");
    const workspaces = answer.kind === "answered" ? workspacesOf(answer.value) : null;
    isLoginChecked = workspaces !== null;
    if (answer.kind === "notStarted") return notStarted;
    return workspaces ? { kind: "listed", workspaces } : unavailable(`Coder didn't list the workspaces. If it goes on, run: ${login}`);
  }

  return {
    list: async () => listWith(isLoginChecked ? null : await problemWithLogin()),
    listBeforeTurning: async () => listWith(await problemWithLogin()),
    turnOn: (workspace) => turn(workspace, "start", "--no-wait"),
    turnOff: (workspace) => turn(workspace, "stop"),
    stop,
  };
}
