export type Rule = { readonly file: string; readonly old: string; readonly new: string; readonly test: string; readonly name: string };
export type Repeat = { readonly test: string; readonly name: string; readonly times: number };
export type Request = { readonly rules: readonly Rule[] } | { readonly repeat: Repeat };

const mostRules = 100;
const mostTimes = 100;
const fields = ["file", "old", "new", "test", "name"] as const;
const isInside = (path: string) => /^[\w.-]+(?:\/[\w.-]+)*$/.test(path) && !path.split("/").includes("..");
const isUnitTest = (path: string) => isInside(path) && /^tests\/.+\.test\.ts$/.test(path);

export const isPageTest = (path: string) => /^page-tests\/[\w.-]+\.spec\.ts$/.test(path);

function checkName(name: unknown, where: string): void {
  if (typeof name !== "string" || name.trim() === "") throw new Error(`${where} has no name of a test`);
  if (name.startsWith("real ")) throw new Error(`${where} names a real test, which GitHub can't run`);
}

function ruleOf(value: unknown, index: number): Rule {
  const where = `rule ${index + 1}`;
  const rule = (value ?? {}) as Record<string, unknown>;
  const wrong = [...fields.filter((field) => typeof rule[field] !== "string"), ...Object.keys(rule).filter((key) => !fields.some((field) => field === key))];
  if (wrong.length > 0) throw new Error(`${where} needs the texts ${fields.join(", ")}, and nothing else. Look at: ${wrong.join(", ")}`);
  const { file, old, new: replacement, test, name } = rule as Rule;
  if (!isInside(file)) throw new Error(`${where} has a file outside the repository: ${file}`);
  if (!isUnitTest(test)) throw new Error(`${where} needs a file such as tests/state.test.ts: ${test}`);
  if (old === "" || old === replacement) throw new Error(`${where} changes nothing`);
  checkName(name, where);
  return { file, old, new: replacement, test, name };
}

function repeatOf(value: unknown): Repeat {
  const { test, name, times } = (value ?? {}) as Repeat;
  if (typeof test !== "string" || (!isUnitTest(test) && !isPageTest(test))) throw new Error("the repeat needs a file such as tests/state.test.ts or page-tests/page.spec.ts");
  if (!Number.isInteger(times) || times < 1 || times > mostTimes) throw new Error(`the repeat needs a number from 1 to ${mostTimes}`);
  checkName(name, "the repeat");
  return { test, name, times };
}

export function requestOf(text: string): Request {
  const value: unknown = JSON.parse(text);
  if (!Array.isArray(value)) return { repeat: repeatOf((value as { repeat?: unknown } | null)?.repeat) };
  if (value.length === 0 || value.length > mostRules) throw new Error(`the list needs from 1 to ${mostRules} rules`);
  return { rules: value.map(ruleOf) };
}

export function broken(text: string, { file, old, new: replacement }: Rule): string {
  const parts = text.split(old);
  if (parts.length !== 2) throw new Error(`the old text appears ${parts.length - 1} times in ${file}, and must appear once`);
  return parts.join(replacement);
}
