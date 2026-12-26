import { readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { configurationAt, defaultConfigurationPath, explainAndExit, type ReadConfiguration, StartError } from "./configuration.ts";
import type { FileProblem } from "./core/team/file-readers.ts";
import { largestTeamFile, readTeamFile } from "./core/team/team-file.ts";
import { countsOfTeam, type FolderState, importedTeamOf, problemsHere, reportOf, requireSameCounts } from "./core/team/team-import.ts";
import { userRules, withoutUser } from "./core/team/user-calls.ts";
import { knownLooks } from "./http/team.ts";
import { agentsOf, isTeamKind, startErrorOf, teamOf } from "./main.ts";

type ReadFile = Extract<ReturnType<typeof readTeamFile>, { readonly kind: "read" }>["file"];

const usage = "Usage: npm run import -- FILE [CONFIGURATION]";
const answerThatSaves = "import";

const isMissing = (error: unknown): boolean => error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR");

function refused(problems: readonly FileProblem[], total: number): StartError {
  const lines = problems.map(({ place, problem }) => (place === "" ? problem : `${place} ${problem}`));
  const more = total > problems.length ? [`And ${total - problems.length} more.`] : [];
  return new StartError(["The file was refused, and nothing was changed:", ...[...lines, ...more].map((line) => `  ${line}`)].join("\n"));
}

async function bytesOf(path: string): Promise<Uint8Array> {
  const state = await stat(path).catch((error: unknown) => {
    if (isMissing(error)) return null;
    throw error;
  });
  if (!state?.isFile()) throw new StartError("The file of the team doesn't exist, or isn't a file.");
  if (state.size > largestTeamFile) throw new StartError(`The file has more than ${largestTeamFile / 1024 / 1024} MB.`);
  return readFile(path);
}

// Of a folder that doesn't exist, the part that exists still has a real path.
async function realPathOf(path: string): Promise<string> {
  const real = await realpath(path).catch((error: unknown) => {
    if (isMissing(error)) return null;
    throw error;
  });
  return real ?? join(await realPathOf(dirname(path)), basename(path));
}

async function stateOf(path: string): Promise<FolderState> {
  const state = await stat(path).catch((error: unknown) => {
    if (isMissing(error)) return null;
    throw error;
  });
  if (!state) return { realPath: await realPathOf(path), kind: "missing" };
  return { realPath: await realPathOf(path), kind: state.isDirectory() ? "folder" : "notAFolder" };
}

async function foldersOf(file: ReadFile): Promise<ReadonlyMap<string, FolderState>> {
  const folders = new Map<string, FolderState>();
  for (const { id, folder } of file.bots) folders.set(id, await stateOf(folder));
  return folders;
}

function isAccepted(): Promise<boolean> {
  if (!process.stdin.isTTY) return Promise.resolve(false);
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  terminal.on("SIGINT", () => terminal.close());
  terminal.on("close", () => resolve(false));
  terminal.question(`\nType ${answerThatSaves} to save it, or anything else to leave: `, (answer) => {
    resolve(answer.trim() === answerThatSaves);
    terminal.close();
  });
  return promise;
}

async function bring(file: ReadFile, read: ReadConfiguration): Promise<string> {
  const { team: chosen } = read.configuration;
  if (read.warning) console.error(read.warning);
  if (!chosen) throw new StartError('The configuration has no "team", so there is no folder for its data.');
  const folders = await foldersOf(file);
  const teamFolder = await realPathOf(chosen.folder);
  const problems = problemsHere(file, folders, teamFolder, (chosen.user === null ? withoutUser : userRules(chosen.user)).isUserName);
  if (problems.length > 0) throw refused(problems.slice(0, 20), problems.length);
  const known = { ...knownLooks, agents: new Set(agentsOf(read).filter(({ kind }) => isTeamKind(kind)).map(({ entry }) => entry)) };
  const imported = importedTeamOf(file, folders);
  const team = await teamOf(chosen);
  try {
    const result = await team?.teamImport.bring(imported, async (saved) => {
      requireSameCounts(countsOfTeam(imported), saved);
      console.log(reportOf({ file, folders, known, teamFolder }, saved));
      return isAccepted();
    });
    if (result === "notEmpty") throw new StartError("This team already has data. A file enters only in a team without projects, bots, cards, rooms, messages and notes. Nothing was changed.");
    return result === "saved" ? "\nThe team was saved. Start the server to see it." : "\nNothing of the file was saved.";
  } finally {
    await team?.close();
  }
}

async function start([path, configurationPath = defaultConfigurationPath(), ...others]: readonly string[]): Promise<void> {
  if (path === undefined || others.length > 0) throw new StartError(usage);
  const read = readTeamFile(await bytesOf(path));
  if (read.kind === "refused") throw refused(read.problems, read.total);
  console.log(await bring(read.file, await configurationAt(configurationPath)));
}

await start(process.argv.slice(2)).catch((error: unknown) => explainAndExit(startErrorOf(error)));
