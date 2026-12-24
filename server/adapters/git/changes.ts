import { TerminalsError, type Terminals } from "../../core/ports/terminals.ts";
import type { Changes, FileChange } from "../../core/ports/worktrees.ts";

export const fileLimit = 200;
export const outputLimit = 100_000;
const newFileLimit = 1024 * 1024;
const readSeconds = 30;

// Git runs no program of the repository and writes nothing: no lock of the index, no download and no file watcher.
const variables = ["GIT_OPTIONAL_LOCKS=0", "GIT_NO_LAZY_FETCH=1"];
const settings: readonly (readonly [string, string])[] = [["core.fsmonitor", "false"]];

// The output is cut where it is made, and the status is still the one of the program.
const cutOutput = `limit=$1; shift; exec 4>&1; status=$({ { "$@" 4>&-; echo $? >&3; } | head -c "$limit" >&4; } 3>&1); exit "$status"`;
const countRecords = `"$@" | tr -cd '\\000' | wc -c`;
// The names are arguments, never text of the command. A link, a folder and a large file aren't read.
const countNewLines = `for name do
  file="./$name"
  if [ -L "$file" ] || [ ! -f "$file" ] || [ ! -r "$file" ] || [ "$(wc -c < "$file")" -gt ${newFileLimit} ]; then
    echo
    continue
  fi
  numbers=$(git diff --no-index --numstat --no-ext-diff --no-textconv -- /dev/null "$file")
  [ $? -gt 1 ] && echo && continue
  printf '%s\\n' "\${numbers:-0	0}" | head -n 1 | cut -f 1,2
done`;

type Tracked = Omit<FileChange, "lines"> & { readonly oldMode: string; readonly newMode: string; readonly oldObject: string };

const kinds: Readonly<Record<string, FileChange["kind"]>> = { A: "added", D: "removed", M: "modified", R: "renamed", T: "typeChanged", U: "modified" };

// A cut output can end in the middle of a record, which is left out.
const recordsOf = (output: string) => output.split("\0").slice(0, -1);

function trackedIn(output: string): readonly Tracked[] {
  const records = recordsOf(output);
  const files: Tracked[] = [];
  for (let index = 0; index < records.length; ) {
    const [oldMode = "", newMode = "", oldObject = "", , status = ""] = (records[index] ?? "").slice(1).split(" ");
    const isRename = status.startsWith("R");
    const path = records[index + (isRename ? 2 : 1)];
    const previousPath = isRename ? (records[index + 1] ?? null) : null;
    index += isRename ? 3 : 2;
    if (path !== undefined) files.push({ path, previousPath, kind: kinds[status.charAt(0)] ?? "modified", oldMode, newMode, oldObject });
  }
  return files;
}

function linesOf(numbers: string): FileChange["lines"] {
  const [added = "", removed = ""] = numbers.split("\t");
  if (added === "-") return "binary";
  return added && removed ? { added: Number(added), removed: Number(removed) } : "notCounted";
}

function trackedLines(output: string): ReadonlyMap<string, FileChange["lines"]> {
  const records = recordsOf(output);
  const lines = new Map<string, FileChange["lines"]>();
  for (let index = 0; index < records.length; index += 1) {
    const [added = "", removed = "", path = ""] = (records[index] ?? "").split(/\t/);
    const name = path || records[(index += 2)];
    if (name !== undefined) lines.set(name, linesOf(`${added}\t${removed}`));
  }
  return lines;
}

export function changesReader(terminals: Pick<Terminals, "run">) {
  return async (machine: string | null, directory: string, baseCommit: string): Promise<Changes> => {
    const run = (command: readonly string[], from = directory) => terminals.run({ machine, directory: from, command, timeoutSeconds: readSeconds });

    const folder = await run(["test", "-d", directory], "/");
    if (folder.exitCode !== 0) return { kind: "noWorktree" };
    const top = await run(["git", "rev-parse", "--show-cdup"]);
    if (top.exitCode !== 0 || top.output.trim() !== "") return { kind: "noWorktree" };
    if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(baseCommit)) return { kind: "unknownBase" };
    const base = await run(["env", ...variables, "git", "cat-file", "-e", `${baseCommit}^{commit}`]);
    if (base.exitCode !== 0) return { kind: "unknownBase" };

    const configured = await run(["git", "config", "--null", "--name-only", "--get-regexp", "^filter\\."]);
    if (configured.exitCode > 1) throw new TerminalsError("git config failed", true);
    const filters = [...new Set(recordsOf(configured.output).map((key) => key.slice("filter.".length, key.lastIndexOf("."))))];
    const off = filters.flatMap((name): typeof settings => [[`filter.${name}.clean`, ""], [`filter.${name}.smudge`, ""], [`filter.${name}.process`, ""], [`filter.${name}.required`, "false"]]);
    const entries = [...settings, ...off];
    const environment = ["env", ...variables, `GIT_CONFIG_COUNT=${entries.length}`, ...entries.flatMap(([key, value], index) => [`GIT_CONFIG_KEY_${index}=${key}`, `GIT_CONFIG_VALUE_${index}=${value}`])];

    async function succeeded(command: readonly string[]): Promise<string> {
      const { exitCode, output } = await run([...environment, ...command]);
      if (exitCode !== 0) throw new TerminalsError("the changes couldn't be read", true);
      return output;
    }

    async function cut(command: readonly string[]) {
      const { exitCode, output } = await run([...environment, "sh", "-c", cutOutput, "sh", `${outputLimit}`, ...command]);
      const isCut = Buffer.byteLength(output) >= outputLimit;
      if (!isCut && exitCode !== 0) throw new TerminalsError("the changes couldn't be read", true);
      return { output, isCut };
    }

    const difference = (format: string) => ["git", "diff-index", "-z", "-M", "--ignore-submodules=dirty", "--no-ext-diff", "--no-textconv", format, baseCommit, "--"];
    const newFiles = ["git", "ls-files", "-z", "--others", "--exclude-standard"];
    const total = async (command: readonly string[], isCut: boolean, listed: number) =>
      isCut ? Number(await succeeded(["sh", "-c", countRecords, "sh", ...command])) : listed;

    const raw = await cut(difference("--raw"));
    const numbers = await cut(difference("--numstat"));
    const others = await cut(newFiles);
    const tracked = trackedIn(raw.output);
    const untracked = recordsOf(others.output);

    // Git lists a file that was only touched. It is left out if its content is the one of the base.
    const touched = tracked.filter(({ kind, oldMode, newMode }) => kind === "modified" && oldMode === newMode && oldMode.startsWith("100"));
    const objects = touched.length === 0 ? [] : (await succeeded(["git", "hash-object", "--", ...touched.map(({ path }) => path)])).split("\n");
    const same = new Set(touched.filter(({ oldObject }, index) => objects[index] === oldObject).map(({ path }) => path));

    const changed = tracked.filter(({ path }) => !same.has(path));
    const shown = changed.slice(0, fileLimit);
    const added = untracked.slice(0, fileLimit - shown.length);
    const paths = [...shown.map(({ path }) => path), ...added];
    const attributes = filters.length === 0 || paths.length === 0 ? [] : recordsOf(await succeeded(["git", "check-attr", "-z", "filter", "--", ...paths]));
    const filtered = new Set(attributes.filter((_, index) => index % 3 === 0 && filters.includes(attributes[index + 2] ?? "")));
    const newLines = added.length === 0 ? [] : (await succeeded(["sh", "-c", countNewLines, "sh", ...added])).split("\n");
    const counted = trackedLines(numbers.output);
    const fileOf = ({ path, previousPath, kind }: Omit<FileChange, "lines">, lines: FileChange["lines"]): FileChange => ({ path, previousPath, kind, lines: filtered.has(path) ? "notCounted" : lines });

    const files = [
      ...shown.map((file) => fileOf(file, counted.get(file.path) ?? "notCounted")),
      ...added.map((path, index) => fileOf({ path, previousPath: null, kind: "added" }, linesOf(newLines[index] ?? ""))),
    ];
    const all = (await total(difference("--name-only"), raw.isCut, tracked.length)) - same.size + (await total(newFiles, others.isCut, untracked.length));
    return { kind: "changes", files, leftOut: all - files.length };
  };
}
