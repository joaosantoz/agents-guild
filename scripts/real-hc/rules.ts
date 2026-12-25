export type Test = { readonly file: string; readonly name: string; readonly result: "passed" | "failed" | "skipped" };

const isOfRealHc = (path: string) => /^(?:scripts\/real-hc(?:\.ts|\/.*)|\.github\/workflows\/real-hc\.yml)$/.test(path);
const isApart = (path: string) => /^(?:docs|page-tests|development|scripts|\.github)\/|^[^/]+\.md$|^\.(?:gitignore|oxlintrc\.json)$/.test(path);

// A path that nobody thought of runs the tests.
export const isNeeded = (changed: readonly string[]): boolean => changed.some((path) => isOfRealHc(path) || !isApart(path));

const count = (tests: readonly Test[], { file, name }: Test) => tests.filter((test) => test.file === file && test.name === name).length;

const failuresOf = (tests: readonly Test[]) => tests.filter(({ result }) => result === "failed").map(({ file, name }) => `failed: ${file}: ${name}`);

export function problemsOf(listed: readonly Test[], ran: readonly Test[]): readonly string[] {
  const inTheCode = listed.filter(({ result }) => result !== "failed");
  const passed = ran.filter(({ result }) => result === "passed");
  return [
    ...new Set([...failuresOf(listed), ...failuresOf(ran)]),
    ...ran.filter(({ result }) => result === "skipped").map(({ file, name }) => `skipped: ${file}: ${name}`),
    ...inTheCode.filter((test) => count(ran, test) < count(inTheCode, test)).map(({ file, name }) => `didn't run: ${file}: ${name}`),
    ...(inTheCode.length === 0 ? ["No test with the real hc was found"] : []),
    ...(passed.length > inTheCode.length ? [`${passed.length} tests passed, and the code has ${inTheCode.length}`] : []),
  ];
}
