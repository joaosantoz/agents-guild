import { TerminalsError, type Terminals } from "../../core/ports/terminals.ts";
import type { Changes, FileChange } from "../../core/ports/worktrees.ts";

export const fileLimit = 200;
export const outputLimit = 100_000;
const newFileLimit = 1024 * 1024;
const readSeconds = 30;

// Git runs no program of the repository and writes nothing: no lock of the index, no download and no file watcher.
const variables = ["GIT_OPTIONAL_LOCKS=0", "GIT_NO_LAZY_FETCH=1"];
const settings: readonly (readonly [string, string])[] = [["core.fsmonitor", "false"], ["core.hooksPath", "/dev/null"], ["core.splitIndex", "false"]];

// The output is cut where it is made, and the status is still the one of the program.
const cutOutput = `limit=$1; shift; exec 4>&1; status=$({ { "$@" 4>&-; echo $? >&3; } | head -c "$limit" >&4; } 3>&1); exit "$status"`;
// Git lists a file that was only touched until the index is refreshed, so a copy of the index is, outside the repository.
// The copy keeps the time of the index, which Git uses to notice a change made in the same second.
const withRefreshedCopy = `folder=$(mktemp -d) || exit 1
trap 'rm -rf "$folder"' EXIT
trap 'exit 1' HUP INT TERM
cp -p "$(git rev-parse --git-path index)" "$folder/index" || exit 1
export GIT_INDEX_FILE="$folder/index"
git update-index -q --refresh >/dev/null 2>&1
marks=$1
filtered=$2
shift 2
set -f
[ -z "$filtered" ] || git diff-files -z --name-only --ignore-submodules=all -- $filtered | xargs -0 sh -c "$marks" sh >/dev/null 2>&1
set +f
"$@"`;
// With its filter off, Git can't see that a filtered file is unchanged. The ones that are get marked in the copy:
// the content is the one in the index, or the one that a git-lfs pointer in the index describes.
const markUnchanged = `export GIT_LITERAL_PATHSPECS=1
for name do
  file="./$name"
  [ -L "$file" ] || [ ! -f "$file" ] && continue
  entry=$(git ls-files -s -- "$file")
  mode=100644
  [ -x "$file" ] && mode=100755
  [ "\${entry%% *}" = "$mode" ] || continue
  object=\${entry#* }
  object=\${object%% *}
  if [ "$(git hash-object --no-filters -- "$file")" != "$object" ]; then
    pointer=$(git cat-file blob "$object" | head -c 200)
    case $pointer in "version https://git-lfs.github.com/spec/"*) ;; *) continue ;; esac
    digest=$({ sha256sum || shasum -a 256; } 2>/dev/null < "$file" | cut -c 1-64)
    [ -n "$digest" ] || continue
    size=$(($(wc -c < "$file")))
    case $pointer in *"oid sha256:$digest"*"size $size") ;; *) continue ;; esac
  fi
  git update-index --assume-unchanged -- "$file"
done`;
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

const kinds: Readonly<Record<string, FileChange["kind"]>> = { A: "added", D: "removed", M: "modified", R: "renamed", T: "typeChanged", U: "modified" };

// A cut output can end in the middle of a record, which is left out.
const recordsOf = (output: string) => output.split("\0").slice(0, -1);

function trackedIn(output: string): readonly Omit<FileChange, "lines">[] {
  const records = recordsOf(output);
  const files: Omit<FileChange, "lines">[] = [];
  for (let index = 0; index < records.length; ) {
    const status = (records[index] ?? "").split(" ").at(-1) ?? "";
    const isRename = status.startsWith("R");
    const path = records[index + (isRename ? 2 : 1)];
    const previousPath = isRename ? (records[index + 1] ?? null) : null;
    index += isRename ? 3 : 2;
    if (path !== undefined) files.push({ path, previousPath, kind: kinds[status.charAt(0)] ?? "modified" });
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
    const [added = "", removed = "", ...rest] = (records[index] ?? "").split("\t");
    const path = rest.join("\t");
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

    // A filter and a hook of the configuration are programs too, so each one is turned off by its name.
    const configured = await run(["git", "config", "--null", "--name-only", "--get-regexp", "^(filter|hook)\\."]);
    if (configured.exitCode > 1) throw new TerminalsError("git config failed", true);
    const keys = recordsOf(configured.output);
    const namesIn = (section: string) => [...new Set(keys.filter((key) => key.startsWith(`${section}.`) && key.lastIndexOf(".") > section.length).map((key) => key.slice(section.length + 1, key.lastIndexOf("."))))];
    const filters = namesIn("filter");
    const filtersOff = filters.flatMap((name): typeof settings => [[`filter.${name}.clean`, ""], [`filter.${name}.smudge`, ""], [`filter.${name}.process`, ""], [`filter.${name}.required`, "false"]]);
    const off = [...filtersOff, ...namesIn("hook").map((name) => [`hook.${name}.enabled`, "false"] as const)];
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

    // Only the files of a filter are looked at, so that the others cost nothing more. Git takes no other names here.
    const filteredFiles = filters.filter((name) => /^[A-Za-z0-9_.-]+$/.test(name)).map((name) => `:(attr:filter=${name})`).join(" ");
    const difference = (format: string) => ["sh", "-c", withRefreshedCopy, "sh", markUnchanged, filteredFiles, "git", "diff-index", "-z", "-M", "--ignore-submodules=dirty", "--no-ext-diff", "--no-textconv", format, baseCommit, "--"];
    const newFiles = ["git", "ls-files", "-z", "--others", "--exclude-standard"];
    const total = async (command: readonly string[], isCut: boolean, listed: number) =>
      isCut ? Number(await succeeded(["sh", "-c", countRecords, "sh", ...command])) : listed;

    const raw = await cut(difference("--raw"));
    const numbers = await cut(difference("--numstat"));
    const others = await cut(newFiles);
    const tracked = trackedIn(raw.output);
    const untracked = recordsOf(others.output);

    const shown = tracked.slice(0, fileLimit);
    const added = untracked.slice(0, fileLimit - shown.length);
    const paths = [...shown.map(({ path }) => path), ...added];
    const attributes = filters.length === 0 || paths.length === 0 ? [] : recordsOf(await succeeded(["git", "check-attr", "-z", "filter", "--", ...paths]));
    const filtered = new Map(paths.map((_, index) => [attributes[index * 3] ?? "", attributes[index * 3 + 2] ?? ""] as const).filter(([, name]) => filters.includes(name)));
    // Without a program of SHA-256, a pointer of git-lfs can't be compared either.
    const provable = [...filtered.values()].includes("lfs") && (await run(["sh", "-c", "command -v sha256sum || command -v shasum"])).exitCode === 0;
    const newLines = added.length === 0 ? [] : (await succeeded(["sh", "-c", countNewLines, "sh", ...added])).split("\n");
    const counted = trackedLines(numbers.output);
    // Only git-lfs says in the repository what the content is. With another filter, a change can't be told from none.
    const fileOf = ({ path, previousPath, kind }: Omit<FileChange, "lines">, lines: FileChange["lines"]): FileChange => {
      const filter = filtered.get(path);
      if (filter === undefined) return { path, previousPath, kind, lines };
      return { path, previousPath, kind: kind === "modified" && !(filter === "lfs" && provable) ? "unverified" : kind, lines: "notCounted" };
    };

    const files = [
      ...shown.map((file) => fileOf(file, counted.get(file.path) ?? "notCounted")),
      ...added.map((path, index) => fileOf({ path, previousPath: null, kind: "added" }, linesOf(newLines[index] ?? ""))),
    ];
    const all = (await total(difference("--name-only"), raw.isCut, tracked.length)) + (await total(newFiles, others.isCut, untracked.length));
    return { kind: "changes", files, leftOut: all - files.length };
  };
}
