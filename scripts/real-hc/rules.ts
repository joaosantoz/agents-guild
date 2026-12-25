export type Test = { readonly file: string; readonly name: string; readonly result: "passed" | "failed" | "skipped" };

const isOfRealHc = (path: string) => /^(?:scripts\/real-hc(?:\.ts|\/.*)|\.github\/workflows\/real-hc\.yml)$/.test(path);
const isApart = (path: string) => /^(?:docs|page-tests|development|scripts|\.github)\/|^[^/]+\.md$|^\.(?:gitignore|oxlintrc\.json)$/.test(path);

// A path that nobody thought of runs the tests.
export const isNeeded = (changed: readonly string[]): boolean => changed.some((path) => isOfRealHc(path) || !isApart(path));

const count = (tests: readonly Test[], { file, name }: Test) => tests.filter((test) => test.file === file && test.name === name).length;

export function problemsOf(inTheCode: readonly Test[], ran: readonly Test[]): readonly string[] {
  if (inTheCode.length === 0) return ["No test with the real hc was found"];
  const passed = ran.filter(({ result }) => result === "passed");
  return [
    ...ran.filter(({ result }) => result !== "passed").map(({ file, name, result }) => `${result}: ${file}: ${name}`),
    ...inTheCode.filter((test) => count(ran, test) < count(inTheCode, test)).map(({ file, name }) => `didn't run: ${file}: ${name}`),
    ...(passed.length > inTheCode.length ? [`${passed.length} tests passed, and the code has ${inTheCode.length}`] : []),
  ];
}
