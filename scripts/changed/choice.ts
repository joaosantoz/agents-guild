import { posix } from "node:path";

export type Choice = {
  readonly tests: readonly string[];
  readonly leftToGitHub: number;
  readonly unreached: readonly string[];
  readonly hasNoTestToRun?: boolean;
  readonly isUntested?: boolean;
};

const most = 15;
const always = ["tests/imports.test.ts", "tests/schema.test.ts", "tests/terminal-colors.test.ts"];
const ofTheCommand = "tests/command-name.test.ts";
const inModules = /^(?:contract|development|server|web)\//;
const code = /\.(?:ts|vue)$/;
// Documents and the tests of the page have no test in tests/, unless one reads them.
const needsNoTest = /^(?:docs|page-tests)\/|\.md$/;
const quoted = /(["'`])((?:(?!\1)[^\n\\])+)\1/g;

export const isTest = (path: string) => /^tests\/.+\.test\.ts$/.test(path);

// An import, a program that the test starts and a file that it reads are all names in quotes.
function namedBy(path: string, text: string, paths: ReadonlySet<string>): readonly string[] {
  return [...text.matchAll(quoted)].flatMap(([, , name = ""]) => {
    const target = posix.join(posix.dirname(path), name);
    if (paths.has(target)) return [target];
    if (name.includes("/") && paths.has(name)) return [name];
    const folder = posix.join(posix.dirname(path), name.split("${")[0] ?? "");
    if (!name.includes("/") || !folder.endsWith("/") || path.startsWith(folder)) return [];
    return [...paths].filter((other) => other.startsWith(folder));
  });
}

function usersOf(texts: ReadonlyMap<string, string>, paths: ReadonlySet<string>): ReadonlyMap<string, readonly string[]> {
  const pairs = [...texts].flatMap(([path, text]) => namedBy(path, text, paths).map((target) => ({ path, target })));
  return new Map([...Map.groupBy(pairs, ({ target }) => target)].map(([target, users]) => [target, users.map(({ path }) => path)]));
}

function reachedFrom(path: string, users: ReadonlyMap<string, readonly string[]>): ReadonlySet<string> {
  const reached = new Set([path]);
  for (const each of reached) (users.get(each) ?? []).forEach((user) => reached.add(user));
  return reached;
}

// The tests of the rules of the repository. They run beside the chosen ones, so they count neither in the limit nor in what is left to GitHub.
export const rulesFor = (changed: readonly string[]): readonly string[] => [...always, ...(changed.some((path) => path.startsWith("server/command/")) ? [ofTheCommand] : [])];

export function choose(changed: readonly string[], texts: ReadonlyMap<string, string>): Choice {
  const users = usersOf(texts, new Set([...texts.keys(), ...changed]));
  const testsIn = (paths: Iterable<string>) => [...paths].filter((path) => isTest(path) && texts.has(path));
  const reached = new Map(changed.map((path) => [path, testsIn(reachedFrom(path, users))]));
  const rules = rulesFor(changed);
  const withoutRules = (paths: readonly string[]) => new Set(paths.filter((path) => !rules.includes(path)));
  const all = withoutRules([...reached.values()].flat());
  const direct = withoutRules([...testsIn(changed), ...changed.flatMap((path) => testsIn(users.get(path) ?? []))]);
  const tests = all.size > most ? direct : all;
  const isReached = [...reached.values()].some((found) => found.length > 0);
  const hasNoTestToRun = !isReached && changed.length > 0 && changed.every((path) => needsNoTest.test(path));
  const isUntested = !isReached && !hasNoTestToRun && !changed.some((path) => inModules.test(path) && code.test(path));
  return {
    ...(hasNoTestToRun && { hasNoTestToRun }),
    ...(isUntested && { isUntested }),
    tests: [...tests].toSorted(),
    leftToGitHub: all.size - tests.size,
    unreached: hasNoTestToRun ? [] : changed.filter((path) => code.test(path) && !isTest(path) && reached.get(path)?.length === 0),
  };
}
