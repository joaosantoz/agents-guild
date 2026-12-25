import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const start = `import test, { after } from "node:test";\nconst isLeftOut = process.env.AGENTS_GUILD_WITHOUT_REAL !== undefined;\n`;
const named = (name: string, body = "") => `test("real hc: ${name}", { skip: isLeftOut }, () => { ${body} });\n`;

// The script runs in a made-up repository, whose tests have the name of the real ones and use no hc.
async function answerTo(context: TestContext, second: string) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "agents-guild-real-hc-")));
  context.after(() => rmSync(folder, { recursive: true }));
  ["scripts/real-hc.ts", "scripts/real-hc"].forEach((path) => cpSync(join(root, path), join(folder, path), { recursive: true }));
  mkdirSync(join(folder, "tests"));
  writeFileSync(join(folder, "package.json"), '{ "type": "module" }');
  writeFileSync(join(folder, "tests/a.test.ts"), `${start}${named("maple")}`);
  writeFileSync(join(folder, "tests/b.test.ts"), `${start}${second}`);
  const { NODE_TEST_CONTEXT: _, ...environment } = process.env;
  return new Promise<{ readonly code: number; readonly answer: string }>((resolve) => {
    execFile(process.execPath, [join(folder, "scripts/real-hc.ts"), "run"], { cwd: folder, env: environment, timeout: 15_000 }, (error, answer) => resolve({ code: Number(error?.code ?? (error ? -1 : 0)), answer }));
  });
}

test("the check passes when every test did, also beside a test with another name", async (context) => {
  const { code, answer } = await answerTo(context, `${named("biscuit")}test("another", () => { throw new Error("it ran"); });\n`);
  assert.deepEqual([code, answer.trim().split("\n").at(-1)], [0, "2 of 2 tests with the real hc passed"], answer);
});

const failures = {
  "a test fails": named("biscuit", 'throw new Error("maple");'),
  "a file fails after its tests": `${named("biscuit")}after(() => { throw new Error("maple"); });\n`,
  "a file fails only after the real tests ran": `${named("biscuit")}after(() => { if (!isLeftOut) throw new Error("maple"); });\n`,
  "an error comes after the end of a test": named("biscuit", 'setTimeout(() => { throw new Error("maple"); }, 50);'),
  "a file can't be read": `import "./none.ts";\n${named("biscuit")}`,
};

for (const [name, second] of Object.entries(failures)) {
  test(`the check fails and says the file when ${name}`, async (context) => {
    const { code, answer } = await answerTo(context, second);
    assert.equal(code, 1, answer);
    assert.match(answer, /^failed: tests\/b\.test\.ts/m);
  });
}
