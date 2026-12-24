import { createHash } from "node:crypto";
import { readdirSync, readFileSync, watch } from "node:fs";
import { join } from "node:path";

type ChangesOptions = {
  readonly root: string;
  readonly quietFor: number;
  readonly onCode: () => void;
  readonly onPackages: () => void;
};

const folders = ["server", "contract"];
const packages = "package-lock.json";

function digestOf(paths: readonly string[]): string {
  const hash = createHash("sha256");
  paths.forEach((path) => hash.update(`${path}\0`).update(readFileSync(path)).update("\0"));
  return hash.digest("hex");
}

function filesIn(folder: string): readonly string[] {
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  return files.map(({ parentPath, name }) => join(parentPath, name)).toSorted();
}

export function followChanges({ root, quietFor, onCode, onPackages }: ChangesOptions): { readonly stop: () => void } {
  const readCode = () => digestOf(folders.flatMap((folder) => filesIn(join(root, folder))));
  const readPackages = () => digestOf([join(root, packages)]);
  let code = readCode();
  const firstPackages = readPackages();
  let timer: NodeJS.Timeout | undefined;

  function look(): void {
    try {
      if (readPackages() !== firstPackages) {
        stop();
        onPackages();
        return;
      }
      const next = readCode();
      if (next === code) return;
      code = next;
      onCode();
    } catch {
      wait();
    }
  }

  function wait(): void {
    clearTimeout(timer);
    timer = setTimeout(look, quietFor);
  }

  const watchers = [
    ...folders.map((folder) => watch(join(root, folder), { recursive: true }, wait)),
    watch(root, (_event, name) => {
      if (name === packages) wait();
    }),
  ];

  function stop(): void {
    clearTimeout(timer);
    watchers.forEach((watcher) => watcher.close());
  }

  return { stop };
}
