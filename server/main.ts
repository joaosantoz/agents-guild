import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createMachines } from "./adapters/coder/machines.ts";
import { createDevin } from "./adapters/devin/agent.ts";
import { createDroid } from "./adapters/droid/agent.ts";
import { createWorktrees } from "./adapters/git/worktrees.ts";
import { createTerminals } from "./adapters/hc/terminals.ts";
import { createProcesses } from "./adapters/ps/processes.ts";
import { TeamDatabaseError } from "./adapters/sqlite/files.ts";
import { openTeam, type OpenTeam } from "./adapters/sqlite/team.ts";
import { ConfigurationError, readConfiguration, type Configuration } from "./configuration.ts";
import { followAgents } from "./core/agents/live.ts";
import { createTasks } from "./core/tasks/tasks.ts";
import { createTeamCommand } from "./core/team/command.ts";
import { viewsOf } from "./core/terminals/views.ts";
import { followDailyCopy, type CopyNotice } from "./core/team/daily-copy.ts";
import { acceptsTasksAt, followWorkspaces } from "./core/workspaces/live.ts";
import { CommandSocketError, openCommandSocket, socketPathOf } from "./http/command.ts";
import { readPage, type Page } from "./http/page.ts";
import { workspaceRoutes } from "./http/workspaces.ts";
import { createAccess, startServer } from "./http/server.ts";
import { applicationStateOf, createStateSource } from "./http/state.ts";
import { taskRoutes } from "./http/tasks.ts";
import { createTerminalSockets } from "./http/terminals.ts";

type Agent = ReturnType<typeof createDroid>;

const coderTimeout = 20_000;
const turnTimeout = 10 * 60_000;
const adapters = new Map<string, (command: readonly string[]) => Agent>([
  ["droid", createDroid],
  ["devin", createDevin],
]);

class StartError extends Error {}

const codeOf = (error: unknown) => (error instanceof Error && "code" in error ? error.code : null);

const writeLog = (text: string) => console.error(`${new Date().toISOString()} ${text}`);

function after(milliseconds: number, run: () => void): () => void {
  const timer = setTimeout(run, milliseconds);
  return () => clearTimeout(timer);
}

async function configurationAt(path: string): Promise<Configuration> {
  return readConfiguration(path).catch((error: unknown) => {
    if (codeOf(error) === "ENOENT") throw new StartError(`There is no configuration in ${path}. The README has an example.`);
    if (error instanceof ConfigurationError) throw new StartError(`${path}: ${error.message}`);
    throw error;
  });
}

async function builtPage(): Promise<Page> {
  const page = await readPage(fileURLToPath(new URL("../dist", import.meta.url))).catch((error: unknown) => {
    if (codeOf(error) === "ENOENT") return null;
    throw error;
  });
  if (!page?.has("/")) throw new StartError("The page isn't built. Run: npm run build");
  return page;
}

function agentsOf(commands: Configuration["agents"]): readonly Agent[] {
  return Object.entries(commands).map(([name, command]) => {
    const create = adapters.get(name);
    if (!create) throw new StartError(`agents.${name}: isn't an agent that this app knows. It knows ${[...adapters.keys()].join(" and ")}.`);
    return create(command);
  });
}

function startErrorOf(error: unknown): unknown {
  const isKnown = error instanceof TeamDatabaseError || error instanceof CommandSocketError;
  return isKnown ? new StartError(`team.folder: ${error.message}`) : error;
}

async function teamOf(team: Configuration["team"]): Promise<OpenTeam | null> {
  if (!team) return null;
  try {
    socketPathOf(team.folder);
    return await openTeam({ folder: team.folder, now: Date.now });
  } catch (error) {
    throw startErrorOf(error);
  }
}

function textOf(notice: CopyNotice): string {
  if (notice.kind === "copyFailed") return `The daily copy of the team failed, and the server tries again every 30 minutes: ${notice.reason}`;
  const { problem } = notice;
  const problems = { fewerRows: "has more rows than the copy of today", dateAfterToday: "has a date after today", unreadable: "can't be read" };
  return `No old copy of the team was deleted, because ${problem.file} ${problems[problem.kind]}.`;
}

async function start(path: string): Promise<void> {
  const configuration = await configurationAt(path);
  const agents = agentsOf(configuration.agents);
  const page = await builtPage();
  const team = await teamOf(configuration.team);
  const access = createAccess(configuration.allowedOrigins);
  const source = createStateSource({ read: () => applicationStateOf(liveAgents, liveWorkspaces), after });
  const terminals = createTerminals({ command: configuration.hc, environment: process.env });
  const attached = createTerminalSockets(viewsOf(terminals));
  const { repositories } = configuration;
  const tasks = createTasks({
    repositories,
    agents,
    terminals,
    worktrees: createWorktrees(terminals),
    acceptsTasks: (machine) => acceptsTasksAt(machine, liveWorkspaces?.known() ?? null, liveAgents.machineState),
    isListed: (address) => liveAgents.agents().some((agent) => agent.address === address),
    now: Date.now,
    newName: () => `task-${randomBytes(4).toString("hex")}`,
  });
  const options = { runsOnThisComputer: configuration.coder === null, repositories: repositories.map(({ name, defaultBase }) => ({ name, defaultBase })), agents: agents.map(({ name }) => name) };
  const commandSocket =
    configuration.team &&
    team &&
    (await openCommandSocket({
      folder: configuration.team.folder,
      client: fileURLToPath(new URL("command/team.ts", import.meta.url)),
      command: createTeamCommand({ store: team.store, sessions: team.sessions, terminals, processes: createProcesses(), now: Date.now }),
      log: writeLog,
    }).catch((error: unknown) => {
      throw startErrorOf(error);
    }));
  const server = await startServer({
    port: configuration.port,
    access,
    page,
    routes: [...taskRoutes(tasks, options), ...(configuration.coder ? workspaceRoutes(() => liveWorkspaces) : [])],
    sockets: [source.route, attached.route],
    log: ({ method, route, status }) => writeLog(`${method} ${route} ${status}`),
  }).catch((error: unknown) => {
    if (codeOf(error) === "EADDRINUSE") throw new StartError(`port: ${configuration.port} is in use by another program.`);
    throw error;
  });
  const liveAgents = followAgents({ terminals, agents, after, onChange: source.changed });
  const liveWorkspaces = configuration.coder && followWorkspaces({
    machines: createMachines({ ...configuration.coder, environment: process.env, timeoutMilliseconds: coderTimeout, turnTimeoutMilliseconds: turnTimeout }),
    agents: liveAgents.agents,
    isCreatingTask: tasks.isCreatingTask,
    after,
    onChange: source.changed,
  });
  const dailyCopy = team && followDailyCopy({ copy: team.store.copyDaily, now: Date.now, after, tell: (notice) => console.error(textOf(notice)) });

  const stop = async () => {
    liveAgents.stop();
    terminals.stopReading();
    liveWorkspaces?.stop();
    attached.closeAll();
    dailyCopy?.stop();
    await server.close();
    await commandSocket?.close();
    await team?.close();
    process.exit(0);
  };
  (["SIGINT", "SIGTERM", "SIGHUP"] as const).forEach((signal) => process.once(signal, () => void stop()));
  console.log(`Open ${configuration.allowedOrigins[0]}/#token=${access.token}`);
}

await start(process.argv[2] ?? join(homedir(), ".config", "agents-guild", "config.json")).catch((error: unknown) => {
  if (!(error instanceof StartError)) throw error;
  console.error(error.message);
  process.exit(1);
});
