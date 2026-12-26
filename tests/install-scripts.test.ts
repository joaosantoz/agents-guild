import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const invented = { name: "invented-package", version: "1.0.0" };
const archive = `${invented.name}-${invented.version}.tgz`;
const settingsOf = (folder: string) => JSON.parse(readFileSync(join(root, folder, "package.json"), "utf8"));
const write = (path: string, content: unknown) => writeFileSync(path, JSON.stringify(content));

// A project with the npm rules of a folder of the repository, and one package that has an install script.
function projectWithRulesOf(context: TestContext, folder: string) {
  const place = mkdtempSync(join(tmpdir(), "agents-guild-install-"));
  context.after(() => rmSync(place, { recursive: true }));
  const [home, source, project] = ["home", "source", "project"].map((name) => join(place, name)) as [string, string, string];
  [home, source, project].forEach((path) => mkdirSync(path));
  const mark = join(place, "script-ran");
  // npm test gives its own settings to its children as variables, and they would win over the file.
  const npm = (cwd: string, ...words: readonly string[]) => {
    const { status, stdout, stderr } = spawnSync("npm", [...words, "--offline", "--no-audit", "--no-fund"], { cwd, encoding: "utf8", env: { PATH: process.env["PATH"], HOME: home, MARK: mark } });
    return { status, answer: stdout + stderr };
  };
  const install = (allowScripts: Readonly<Record<string, boolean>> | undefined) => {
    const dependencies = { [invented.name]: `file:${archive}` };
    write(join(project, "package.json"), { name: "project", dependencies, allowScripts });
    write(join(project, "package-lock.json"), {
      name: "project",
      lockfileVersion: 3,
      requires: true,
      packages: { "": { name: "project", dependencies }, [`node_modules/${invented.name}`]: { version: invented.version, resolved: `file:${archive}`, hasInstallScript: true } },
    });
    return { ...npm(project, "ci"), ran: existsSync(mark) };
  };
  write(join(source, "package.json"), { ...invented, scripts: { install: 'touch "$MARK"' } });
  const packed = npm(source, "pack", "--pack-destination", project);
  assert.equal(packed.status, 0, packed.answer);
  copyFileSync(join(root, folder, ".npmrc"), join(project, ".npmrc"));
  return install;
}

test("npm may run the install script of node-pty, in the version that is installed, and of no other package", () => {
  const { dependencies, allowScripts } = settingsOf(".");
  assert.deepEqual(allowScripts, { fsevents: false, [`node-pty@${dependencies["node-pty"]}`]: true });
  assert.equal(settingsOf("page-tests").allowScripts, undefined);
});

[".", "page-tests"].forEach((folder) => {
  test(`npm ci stops before the install script of a package that isn't in the list, with the rules of ${folder}`, (context) => {
    const install = projectWithRulesOf(context, folder);
    const { allowScripts } = settingsOf(folder);
    const refused = install(allowScripts);
    assert.equal(refused.ran, false, "the script ran");
    assert.notEqual(refused.status, 0);
    assert.match(refused.answer, /ESTRICTALLOWSCRIPTS[^]*invented-package@1\.0\.0/);
    const allowed = install({ ...allowScripts, [`file:${archive}`]: true });
    assert.deepEqual({ status: allowed.status, ran: allowed.ran }, { status: 0, ran: true }, allowed.answer);
  });
});
