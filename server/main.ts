import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createMachines } from "./adapters/coder/machines.ts";
import { createDevin } from "./adapters/devin/agent.ts";
import { createDroid } from "./adapters/droid/agent.ts";
import { createTerminals } from "./adapters/hc/terminals.ts";
import { ConfigurationError, readConfiguration, type Configuration } from "./configuration.ts";
import { followAgents } from "./core/agents/live.ts";
import { followWorkspaces } from "./core/workspaces/live.ts";
import { readPage, type Page } from "./http/page.ts";
import { workspaceRoutes } from "./http/workspaces.ts";
import { createAccess, startServer } from "./http/server.ts";
import { applicationStateOf, createStateSource } from "./http/state.ts";

type Agent = ReturnType<typeof createDroid>;

const coderTimeout = 20_000;
const turnTimeout = 10 * 60_000;
const adapters = new Map<string, (command: readonly string[]) => Agent>([
  ["droid", createDroid],
  ["devin", createDevin],
]);

class StartError extends Error {}

const codeOf = (error: unknown) => (error instanceof Error && "code" in error ? error.code : null);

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

async function start(path: string): Promise<void> {
  const configuration = await configurationAt(path);
  const agents = agentsOf(configuration.agents);
  const page = await builtPage();
  const access = createAccess(configuration.allowedOrigins);
  const source = createStateSource({ read: () => applicationStateOf(liveAgents, liveWorkspaces), after });
  const server = await startServer({
    port: configuration.port,
    access,
    page,
    routes: configuration.coder ? workspaceRoutes(() => liveWorkspaces) : [],
    sockets: [source.route],
    log: ({ method, route, status }) => console.error(`${new Date().toISOString()} ${method} ${route} ${status}`),
  }).catch((error: unknown) => {
    if (codeOf(error) === "EADDRINUSE") throw new StartError(`port: ${configuration.port} is in use by another program.`);
    throw error;
  });
  const terminals = createTerminals({ command: configuration.hc, environment: process.env });
  const liveAgents = followAgents({ terminals, agents, after, onChange: source.changed });
  const liveWorkspaces = configuration.coder && followWorkspaces({
    machines: createMachines({ ...configuration.coder, environment: process.env, timeoutMilliseconds: coderTimeout, turnTimeoutMilliseconds: turnTimeout }),
    agents: liveAgents.agents,
    isCreatingTask: () => false,
    after,
    onChange: source.changed,
  });

  const stop = async () => {
    liveAgents.stop();
    liveWorkspaces?.stop();
    await server.close();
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
