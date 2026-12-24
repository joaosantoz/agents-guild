import { execFile } from "node:child_process";
import type { Machines, Workspace, WorkspaceList } from "../../core/ports/machines.ts";

export type CoderOptions = {
  readonly url: string;
  readonly command: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly timeoutMilliseconds: number;
};

type Fields = Readonly<Record<string, unknown>>;
type CoderAnswer = { readonly kind: "answered"; readonly value: unknown } | { readonly kind: "failed" } | { readonly kind: "notStarted" };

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

const fieldsOf = (value: unknown): Fields => (typeof value === "object" && value !== null ? { ...value } : {});

function answerOf(text: string): CoderAnswer {
  try {
    return { kind: "answered", value: JSON.parse(text) };
  } catch {
    return { kind: "failed" };
  }
}

function runCoder({ command, environment, timeoutMilliseconds }: CoderOptions, options: readonly string[]): Promise<CoderAnswer> {
  return new Promise((resolve) => {
    const child = execFile(command, options, { env: environment, timeout: timeoutMilliseconds, killSignal: "SIGKILL", maxBuffer: 16 * 1024 * 1024 }, (error, output) => {
      if (!error) return resolve(answerOf(output));
      return resolve({ kind: child.pid === undefined ? "notStarted" : "failed" });
    });
    child.stdin?.on("error", () => undefined);
    child.stdin?.end();
  });
}

function originOf(value: unknown): string | null {
  const { url } = fieldsOf(Array.isArray(value) ? value[0] : value);
  return typeof url === "string" && URL.canParse(url) ? new URL(url).origin : null;
}

function stateOf(build: Fields): Workspace["state"] {
  const states = build.status === "pending" ? statesByTransition.get(build.transition) : statesByBuild.get(build.status);
  return states ?? "unknown";
}

function workspaceOf(value: unknown): Workspace | null {
  const { name, template_name: template, latest_build: build } = fieldsOf(value);
  if (typeof name !== "string" || !name) return null;
  return { name, machine: `coder.${name}`, template: typeof template === "string" ? template : "", state: stateOf(fieldsOf(build)), deletionAtMilliseconds: null };
}

function workspacesOf(value: unknown): readonly Workspace[] | null {
  if (!Array.isArray(value)) return null;
  const workspaces = value.flatMap((item) => workspaceOf(item) ?? []);
  return workspaces.length === value.length ? workspaces : null;
}

const unavailable = (instruction: string): WorkspaceList => ({ kind: "unavailable", instruction });
const notStarted = unavailable("The command of Coder didn't start. Check coder.command in the configuration.");

export function createMachines(options: CoderOptions): Pick<Machines, "list"> {
  const login = `coder login ${options.url}`;
  let isLoginChecked = false;

  async function problemWithLogin(): Promise<WorkspaceList | null> {
    const answer = await runCoder(options, ["whoami", "--output", "json"]);
    if (answer.kind === "notStarted") return notStarted;
    const origin = answer.kind === "answered" ? originOf(answer.value) : null;
    if (origin === null) return unavailable(`Coder didn't confirm the login. Run: ${login}`);
    return origin === options.url ? null : unavailable(`The command of Coder uses another address. Run: ${login}`);
  }

  return {
    list: async () => {
      const problem = isLoginChecked ? null : await problemWithLogin();
      if (problem) return problem;
      const answer = await runCoder(options, ["list", "--output", "json"]);
      const workspaces = answer.kind === "answered" ? workspacesOf(answer.value) : null;
      isLoginChecked = workspaces !== null;
      if (answer.kind === "notStarted") return notStarted;
      return workspaces ? { kind: "listed", workspaces } : unavailable(`Coder didn't list the workspaces. If it goes on, run: ${login}`);
    },
  };
}
