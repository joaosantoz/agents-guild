import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { nameForUser } from "./core/team/user-calls.ts";

export type Repository = {
  readonly name: string;
  readonly path: string;
  readonly worktreeRoot: string;
  readonly defaultBase: string;
};

export type Configuration = {
  readonly port: number;
  readonly allowedOrigins: readonly string[];
  readonly hc: string;
  readonly coder: { readonly url: string; readonly command: string } | null;
  readonly agents: Readonly<Record<string, readonly string[]>>;
  readonly repositories: readonly Repository[];
  readonly team: { readonly folder: string; readonly user: string | null; readonly answersPermissions: boolean; readonly keepsAwake: boolean } | null;
};

type Fields = Readonly<Record<string, unknown>>;

export class ConfigurationError extends Error {
  readonly field: string;

  constructor(field: string, problem: string) {
    super(`${field}: ${problem}`);
    this.name = "ConfigurationError";
    this.field = field;
  }
}

function fieldsOf(value: unknown, field: string, known: readonly string[]): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ConfigurationError(field, "must be an object");
  const unknown = Object.keys(value).find((name) => !known.includes(name));
  if (unknown !== undefined) throw new ConfigurationError(field === "configuration" ? unknown : `${field}.${unknown}`, "is not a field of the configuration");
  return { ...value };
}

function textOf(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) throw new ConfigurationError(field, "must be a text that isn't empty");
  return value;
}

function listOf<Item>(value: unknown, field: string, read: (item: unknown, field: string) => Item): readonly Item[] {
  if (!Array.isArray(value)) throw new ConfigurationError(field, "must be a list");
  return value.map((item, index) => read(item, `${field}[${index}]`));
}

function portOf(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 65535) throw new ConfigurationError("port", "must be a whole number from 1 to 65535");
  return value;
}

function originOf(value: unknown, field: string): string {
  const text = textOf(value, field);
  const url = URL.canParse(text) ? new URL(text) : null;
  if (!url || !["http:", "https:"].includes(url.protocol) || url.origin !== text) throw new ConfigurationError(field, "must be only a protocol and a host, such as https://coder.example.com");
  return text;
}

function originsOf(value: unknown): readonly string[] {
  const origins = listOf(value, "allowedOrigins", originOf);
  if (!origins.length) throw new ConfigurationError("allowedOrigins", "must have at least one address");
  return origins;
}

function folderOf(value: unknown, field: string): string {
  const text = textOf(value, field);
  if (!isAbsolute(text)) throw new ConfigurationError(field, "must be a whole path, which starts with /");
  return text;
}

function referenceOf(value: unknown, field: string): string {
  const text = textOf(value, field);
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(text)) throw new ConfigurationError(field, "must be the name of a branch, such as origin/main");
  return text;
}

function coderOf(value: unknown): Configuration["coder"] {
  const { url, command = "coder" } = fieldsOf(value, "coder", ["url", "command"]);
  return { url: originOf(url, "coder.url"), command: textOf(command, "coder.command") };
}

function agentsOf(value: unknown): Configuration["agents"] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ConfigurationError("agents", "must be an object");
  const agents = Object.entries(value).map(([name, command]) => [name, listOf(command, `agents.${name}`, textOf)] as const);
  if (!agents.length) throw new ConfigurationError("agents", "must have at least one agent");
  const withoutCommand = agents.find(([, command]) => !command.length);
  if (withoutCommand) throw new ConfigurationError(`agents.${withoutCommand[0]}`, "must have at least the name of the program");
  return Object.fromEntries(agents);
}

function repositoryOf(value: unknown, field: string): Repository {
  const { name, path, worktreeRoot, defaultBase } = fieldsOf(value, field, ["name", "path", "worktreeRoot", "defaultBase"]);
  return {
    name: textOf(name, `${field}.name`),
    path: folderOf(path, `${field}.path`),
    worktreeRoot: folderOf(worktreeRoot, `${field}.worktreeRoot`),
    defaultBase: referenceOf(defaultBase, `${field}.defaultBase`),
  };
}

function repositoriesOf(value: unknown): readonly Repository[] {
  const repositories = listOf(value, "repositories", repositoryOf);
  const names = repositories.map(({ name }) => name);
  const repeated = names.findIndex((name, index) => names.indexOf(name) !== index);
  if (repeated !== -1) throw new ConfigurationError(`repositories[${repeated}].name`, "is the name of another repository");
  return repositories;
}

function userOf(value: unknown): string {
  const name = nameForUser(textOf(value, "team.user"));
  if (name === null) throw new ConfigurationError("team.user", "must be a name that a bot could have: up to 50 characters, without spaces or signs that a command would read, and not user, app, list, cancel or everyone");
  return name;
}

function teamOf(value: unknown): Configuration["team"] {
  const { folder, user, answersPermissions = false, keepsAwake = true } = fieldsOf(value, "team", ["folder", "user", "answersPermissions", "keepsAwake"]);
  if (typeof answersPermissions !== "boolean") throw new ConfigurationError("team.answersPermissions", "must be true or false");
  if (typeof keepsAwake !== "boolean") throw new ConfigurationError("team.keepsAwake", "must be true or false");
  return { folder: folderOf(folder, "team.folder"), user: user === undefined ? null : userOf(user), answersPermissions, keepsAwake };
}

export function parseConfiguration(value: unknown): Configuration {
  const { port: portValue = 4317, allowedOrigins, hc = "hc", coder, agents, repositories = [], team } = fieldsOf(value, "configuration", ["port", "allowedOrigins", "hc", "coder", "agents", "repositories", "team"]);
  const port = portOf(portValue);
  return {
    port,
    allowedOrigins: originsOf(allowedOrigins === undefined ? [`http://127.0.0.1:${port}`] : allowedOrigins),
    hc: textOf(hc, "hc"),
    coder: coder === undefined ? null : coderOf(coder),
    agents: agentsOf(agents),
    repositories: repositoriesOf(repositories),
    team: team === undefined ? null : teamOf(team),
  };
}

function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new ConfigurationError("configuration", "is not valid JSON");
  }
}

export async function readConfiguration(path: string): Promise<Configuration> {
  return parseConfiguration(jsonOf(await readFile(path, "utf8")));
}

export class StartError extends Error {}

export const defaultConfigurationPath = (): string => join(homedir(), ".config", "agents-guild", "config.json");

export async function configurationAt(path: string): Promise<Configuration> {
  return readConfiguration(path).catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") throw new StartError(`There is no configuration in ${path}. The README has an example. To use another file: npm start -- /path/to/config.json`);
    if (error instanceof ConfigurationError) throw new StartError(`${path}: ${error.message}`);
    throw error;
  });
}

export function explainAndExit(error: unknown): never {
  if (!(error instanceof StartError)) throw error;
  console.error(error.message);
  process.exit(1);
}
