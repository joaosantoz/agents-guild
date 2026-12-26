export type Test = { readonly file: string; readonly name: string; readonly result: "passed" | "failed" | "skipped" };

export type LeftOut = { readonly file: string; readonly name: string; readonly reason: string };

export const kinds = {
  hc: { title: "real hc", leftOut: [] },
  claude: {
    title: "real Claude Code",
    leftOut: [
      {
        file: "tests/claude-sandbox.test.ts",
        name: "real Claude Code: in the sandbox, a program of a bot can't act as another by any path, and guild works beside it",
        reason: "it needs the sandbox of macOS",
      },
    ],
  },
} as const satisfies Record<string, { readonly title: string; readonly leftOut: readonly LeftOut[] }>;

const isOfRealHc = (path: string) => /^(?:scripts\/real-hc(?:\.ts|\/.*)|\.github\/workflows\/real-hc\.yml)$/.test(path);
const isApart = (path: string) => /^(?:docs|page-tests|scripts|\.github)\/|^[^/]+\.md$|^\.(?:gitignore|oxlintrc\.json)$/.test(path);

// A path that nobody thought of runs the tests.
export const isNeeded = (changed: readonly string[]): boolean => changed.some((path) => isOfRealHc(path) || !isApart(path));

export const isNeededWithClaude = (changed: readonly string[]): boolean => isNeeded(changed.filter((path) => !path.startsWith("web/")));

const count = (tests: readonly Test[], { file, name }: Test) => tests.filter((test) => test.file === file && test.name === name).length;

const failuresOf = (tests: readonly Test[]) => tests.filter(({ result }) => result === "failed").map(({ file, name }) => `failed: ${file}: ${name}`);

const isSame = (one: Omit<LeftOut, "reason">) => (other: Omit<LeftOut, "reason">) => one.file === other.file && one.name === other.name;

export function problemsOf(listed: readonly Test[], ran: readonly Test[], { title, leftOut }: { readonly title: string; readonly leftOut: readonly LeftOut[] }): readonly string[] {
  const inTheCode = listed.filter(({ result }) => result !== "failed");
  const passed = ran.filter(({ result }) => result === "passed");
  return [
    ...new Set([...failuresOf(listed), ...failuresOf(ran)]),
    ...ran.filter((test) => test.result === "skipped" && !leftOut.some(isSame(test))).map(({ file, name }) => `skipped: ${file}: ${name}`),
    ...inTheCode.filter((test) => count(ran, test) < count(inTheCode, test)).map(({ file, name }) => `didn't run: ${file}: ${name}`),
    ...(inTheCode.length === 0 ? [`No test with the ${title} was found`] : []),
    ...(passed.length > inTheCode.length ? [`${passed.length} tests passed, and the code has ${inTheCode.length}`] : []),
    ...leftOut.filter((test) => !listed.some(isSame(test))).map(({ file, name }) => `left out, but not in the code: ${file}: ${name}`),
  ];
}
