import type { Stats } from "node:fs";
import { lstat, readFile, readlink, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import { openFolderProblem } from "./core/team/closed-files.ts";
import type { OpenFolder } from "./core/team/files.ts";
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
  readonly github: { readonly tokenFile: string } | null;
  readonly team: { readonly folder: string; readonly user: string | null; readonly answersPermissions: boolean; readonly answersQuestions: boolean; readonly keepsAwake: boolean; readonly opensFolders?: readonly string[]; readonly setup?: string | null } | null;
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
  const { folder, user, answersPermissions = false, answersQuestions = false, keepsAwake = true, opensFolders, setup } = fieldsOf(value, "team", ["folder", "user", "answersPermissions", "answersQuestions", "keepsAwake", "opensFolders", "setup"]);
  if (typeof answersPermissions !== "boolean") throw new ConfigurationError("team.answersPermissions", "must be true or false");
  if (typeof answersQuestions !== "boolean") throw new ConfigurationError("team.answersQuestions", "must be true or false");
  if (typeof keepsAwake !== "boolean") throw new ConfigurationError("team.keepsAwake", "must be true or false");
  return { folder: folderOf(folder, "team.folder"), user: user === undefined ? null : userOf(user), answersPermissions, answersQuestions, keepsAwake, ...(opensFolders !== undefined && { opensFolders: listOf(opensFolders, "team.opensFolders", folderOf) }), ...(setup !== undefined && { setup: setup === null ? null : textOf(setup, "team.setup") }) };
}

function githubOf(value: unknown): Configuration["github"] {
  const { tokenFile } = fieldsOf(value, "github", ["tokenFile"]);
  return { tokenFile: folderOf(tokenFile, "github.tokenFile") };
}

export function parseConfiguration(value: unknown): Configuration {
  const { port: portValue = 4317, allowedOrigins, hc = "hc", coder, agents, repositories = [], github, team } = fieldsOf(value, "configuration", ["github", "port", "allowedOrigins", "hc", "coder", "agents", "repositories", "team"]);
  const port = portOf(portValue);
  return {
    port,
    allowedOrigins: originsOf(allowedOrigins === undefined ? [`http://127.0.0.1:${port}`] : allowedOrigins),
    hc: textOf(hc, "hc"),
    coder: coder === undefined ? null : coderOf(coder),
    agents: agentsOf(agents),
    repositories: repositoriesOf(repositories),
    github: github === undefined ? null : githubOf(github),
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

export class StartError extends Error {}

export type ReadConfiguration = {
  readonly configuration: Configuration;
  readonly files: readonly string[];
  // The folders of these files, also by their real paths.
  readonly folders: readonly string[];
  readonly openFolders: readonly OpenFolder[];
  readonly fileOf: (field: string) => string;
  readonly setup: { readonly written: string; readonly path: string } | null;
  readonly warning: string | null;
};

type File = { readonly path: string; readonly fields: Fields };

// A field that opens access by the network. In a file that many computers share, it would open all of them.
const onlyLocal: readonly string[] = ["phone"];

const isObject = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const codeOf = (error: unknown): unknown => (error instanceof Error && "code" in error ? error.code : null);
const quoted = (path: string): string => `'${path.replaceAll("'", "'\\''")}'`;

export function merged(shared: Fields, local: Fields): Fields {
  const both = Object.entries(local).map(([name, value]) => {
    const before = Object.hasOwn(shared, name) ? shared[name] : undefined;
    return [name, isObject(before) && isObject(value) ? merged(before, value) : value] as const;
  });
  return Object.fromEntries([...Object.entries(shared), ...both]);
}

// The name of an agent can have a dot, so the field is compared with the names that exist, and the longest one wins.
export function isFromLocal(field: string, shared: Fields, local: Fields): boolean {
  const name = Object.keys(merged(shared, local))
    .filter((known) => field === known || field.startsWith(`${known}.`) || field.startsWith(`${known}[`))
    .toSorted((one, other) => other.length - one.length)[0];
  if (name === undefined || !Object.hasOwn(local, name)) return false;
  const [before, after] = [Object.hasOwn(shared, name) ? shared[name] : undefined, local[name]];
  return isObject(before) && isObject(after) ? isFromLocal(field.slice(name.length + 1), before, after) : true;
}

export function localPathOf(path: string): string {
  const extension = extname(path);
  return join(dirname(path), `${basename(path, extension)}.local${extension}`);
}

// As the limit of Linux. Only a link that changes during the walk gets here, because realpath refuses a circle.
const mostLinks = 40;

// Every link that the system follows to reach the file, also one in the place of a folder. A ".." counts from where the link led.
async function linksTo(path: string): Promise<readonly string[]> {
  const links: string[] = [];
  let folder = "/";
  let names = (isAbsolute(path) ? path : `${process.cwd()}/${path}`).split("/");
  while (names.length) {
    const [name = "", ...rest] = names;
    const place = join(folder, name);
    const target = (await lstat(place)).isSymbolicLink() ? await readlink(place) : null;
    if (target === null) folder = place;
    else {
      links.push(place);
      if (isAbsolute(target)) folder = "/";
    }
    if (links.length > mostLinks) throw new StartError(`${path} has too many links.`);
    names = target === null ? rest : [...target.split("/"), ...rest];
  }
  return links;
}

// Who can write in one of these places can change the configuration: the file, its folder, and the folder of each link on the way.
export async function writersOf(path: string): Promise<string | null> {
  const real = await realpath(path);
  const links = await linksTo(path);
  const places = [...new Set([real, dirname(real), ...links.map((link) => dirname(link))])];
  const ofLinks = links.map(async (place) => ({ place, ...ownerOf(await lstat(place)), isOpen: false }));
  const entries = await Promise.all([...ofLinks, ...places.map(async (place) => ({ place, ...ownerOf(await stat(place)) }))]);
  const foreign = entries.find(({ uid }) => uid !== 0 && uid !== process.getuid?.());
  if (foreign) return `${foreign.place} belongs to another user of this computer.`;
  const open = entries.filter(({ isOpen }) => isOpen).map(({ place }) => place);
  return open.length ? `Other users of this computer can change ${open.join(" and ")}. Run: chmod go-w ${open.map(quoted).join(" ")}` : null;
}

async function refuseWriters(path: string): Promise<void> {
  const writers = await writersOf(path);
  if (writers) throw new StartError(`${path} isn't read. ${writers}`);
}

// In a folder such as /tmp, the system lets nobody rename or delete the file of another user.
function ownerOf(entry: Stats): { readonly uid: number; readonly isOpen: boolean } {
  const keepsOwners = entry.isDirectory() && (entry.mode & 0o1000) !== 0;
  return { uid: entry.uid, isOpen: (entry.mode & 0o022) !== 0 && !keepsOwners };
}

const isLink = async (path: string): Promise<boolean> => (await lstat(path).catch(() => null))?.isSymbolicLink() ?? false;

// The places are checked before the reading. After it, someone could have put the right file back.
async function fileAt(path: string, check: (path: string) => Promise<void> = async () => undefined): Promise<File | null> {
  try {
    await check(path);
    return { path, fields: fieldsIn(jsonOf(await readFile(path, "utf8"))) };
  } catch (error) {
    if (error instanceof StartError) throw error;
    if (error instanceof ConfigurationError) throw new StartError(`${path}: ${error.message}`);
    if (codeOf(error) === "ENOENT" && !(await isLink(path))) return null;
    if (codeOf(error) === "ENOENT") throw new StartError(`${path} is a link to a file that doesn't exist.`);
    throw new StartError(`${path} can't be read: ${String(codeOf(error) ?? "unknown error")}.`);
  }
}

function fieldsIn(value: unknown): Fields {
  if (!isObject(value)) throw new ConfigurationError("configuration", "must be an object");
  return value;
}

const realPathOf = (path: string): Promise<string | null> => realpath(path).catch(() => null);

async function openFolderOf(written: string, field: string, foldersOfApp: readonly string[]): Promise<OpenFolder> {
  const real = await realPathOf(written);
  if (real === null || !(await stat(real)).isDirectory()) throw new ConfigurationError(field, "isn't a folder that exists");
  const problem = openFolderProblem(real, (await realPathOf(homedir())) ?? homedir(), foldersOfApp);
  if (problem !== null) throw new ConfigurationError(field, problem);
  // Without the bars at the end, as the paths that are compared with it.
  return { written: resolve(written), real };
}

async function openFoldersOf({ team }: Configuration, folders: readonly string[]): Promise<readonly OpenFolder[]> {
  if (!team?.opensFolders) return [];
  const foldersOfApp = [...folders, (await realPathOf(team.folder)) ?? team.folder];
  return Promise.all(team.opensFolders.map((folder, index) => openFolderOf(folder, `team.opensFolders[${index}]`, foldersOfApp)));
}

export const defaultConfigurationPath = (): string => join(homedir(), ".config", "agents-guild", "config.json");

export async function configurationAt(path: string): Promise<ReadConfiguration> {
  const shared = await fileAt(path);
  if (!shared) throw new StartError(`There is no configuration in ${path}. The README has an example. To use another file: npm start -- /path/to/config.json`);
  const localPath = localPathOf(path);
  const misplaced = onlyLocal.find((name) => Object.hasOwn(shared.fields, name));
  if (misplaced !== undefined) throw new StartError(`${path}: ${misplaced}: opens access by the network, so it is accepted only in the file of this computer, ${localPath}`);
  if (isObject(shared.fields["team"]) && Object.hasOwn(shared.fields["team"], "opensFolders")) throw new StartError(`${path}: team.opensFolders: is about the folders of one computer, so it is accepted only in ${localPath}`);
  const local = await fileAt(localPath, refuseWriters);
  const missing = onlyLocal.find((name) => local && Object.hasOwn(local.fields, name));
  if (missing !== undefined) throw new StartError(`${localPath}: ${missing}: this version of the app doesn't have this option`);
  // A path such as /dev/fd/3 has no place to look at.
  const writers = await writersOf(path).catch(() => null);
  const warning = writers && `${path}: who writes in this file chooses the programs that the app runs. ${writers}`;
  const fileOf = (field: string) => (local && isFromLocal(field, shared.fields, local.fields) ? local.path : shared.path);
  try {
    const configuration = parseConfiguration(local ? merged(shared.fields, local.fields) : shared.fields);
    const files = [shared, ...(local ? [local] : [])].map((file) => file.path);
    const realFiles = await Promise.all(files.map(realPathOf));
    const folders = [...new Set([...files.map((file) => resolve(file)), ...realFiles.filter((file) => file !== null)].map((file) => dirname(file)))];
    const written = configuration.team?.setup ?? null;
    const setup = written === null ? null : { written, path: resolve(dirname(fileOf("team.setup")), written) };
    return { configuration, files, folders, openFolders: await openFoldersOf(configuration, folders), fileOf, setup, warning };
  } catch (error) {
    if (error instanceof ConfigurationError) throw new StartError(`${fileOf(error.field)}: ${error.message}`);
    throw error;
  }
}

export const addressText = ({ configuration, files }: ReadConfiguration, token: string): string => `Open ${configuration.allowedOrigins[0]}/#token=${token}\nConfiguration: ${files.join(" and ")}`;

export function explainAndExit(error: unknown): never {
  if (!(error instanceof StartError)) throw error;
  console.error(error.message);
  process.exit(1);
}
