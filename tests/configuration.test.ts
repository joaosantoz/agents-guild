import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { ConfigurationError, configurationAt, localPathOf, parseConfiguration, StartError } from "../server/configuration.ts";

const repository = { name: "example", path: "/home/me/example", worktreeRoot: "/home/me/worktrees", defaultBase: "origin/main" };
const smallest = { agents: { droid: ["droid"] } };
const refuses = (changes: object, field: string) => {
  assert.throws(
    () => parseConfiguration({ ...smallest, ...changes }),
    (error) => error instanceof ConfigurationError && error.field === field && error.message.startsWith(`${field}: `),
    `${field} in ${JSON.stringify(changes)}`,
  );
};

test("the smallest configuration receives the default values", () => {
  assert.deepEqual(parseConfiguration(smallest), { port: 4317, allowedOrigins: ["http://127.0.0.1:4317"], hc: "hc", coder: null, agents: { droid: ["droid"] }, repositories: [], github: null, team: null });
  assert.deepEqual(parseConfiguration({ ...smallest, port: 5000 }).allowedOrigins, ["http://127.0.0.1:5000"]);
});

test("the example of the README is valid, and every value is kept", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const example: object = JSON.parse(readme.split("```json\n")[1]?.split("```")[0] ?? "");
  const coder = { url: "https://coder.example.com", command: "coder" };
  assert.deepEqual(parseConfiguration(example), { ...example, coder: null, github: null });
  assert.deepEqual(parseConfiguration({ ...example, coder }), { ...example, coder, github: null });
});

test("an invalid value is refused with the name of the field", () => {
  [0, 65536, 1.5, "4317"].forEach((port) => refuses({ port }, "port"));
  refuses({ hc: "" }, "hc");
  ["port", "allowedOrigins", "hc", "coder", "agents", "repositories", "team"].forEach((field) => refuses({ [field]: null }, field));
  refuses({ allowedOrigins: [] }, "allowedOrigins");
  refuses({ allowedOrigins: "http://127.0.0.1:4317" }, "allowedOrigins");
  ["https://example.com/", "https://example.com/page", "ftp://example.com", "example.com", "*"].forEach((origin) => refuses({ allowedOrigins: ["http://127.0.0.1:4317", origin] }, "allowedOrigins[1]"));
  refuses({ coder: "coder" }, "coder");
  refuses({ coder: {} }, "coder.url");
  refuses({ coder: { url: "https://name:secret@example.com" } }, "coder.url");
  refuses({ coder: { url: "https://example.com", command: 1 } }, "coder.command");
  [undefined, {}, []].forEach((agents) => refuses({ agents }, "agents"));
  refuses({ agents: { droid: "droid" } }, "agents.droid");
  refuses({ agents: { droid: [] } }, "agents.droid");
  refuses({ agents: { devin: ["devin", 1] } }, "agents.devin[1]");
  refuses({ repositories: {} }, "repositories");
  refuses({ team: {} }, "team.folder");
  refuses({ team: { folder: "team" } }, "team.folder");
  refuses({ team: { folder: "/home/me/team", name: "one" } }, "team.name");
  ["yes", 1, null].forEach((answersPermissions) => refuses({ team: { folder: "/home/me/team", answersPermissions } }, "team.answersPermissions"));
  ["yes", 1, null].forEach((answersQuestions) => refuses({ team: { folder: "/home/me/team", answersQuestions } }, "team.answersQuestions"));
  ["yes", 0, null].forEach((keepsAwake) => refuses({ team: { folder: "/home/me/team", keepsAwake } }, "team.keepsAwake"));
  refuses({ team: { folder: "/home/me/team", opensFolders: "/home/me/designs" } }, "team.opensFolders");
  refuses({ team: { folder: "/home/me/team", opensFolders: ["/home/me/designs", "~/designs"] } }, "team.opensFolders[1]");
  ["", "two words", "user", "everyone", 1].forEach((user) => refuses({ team: { folder: "/home/me/team", user } }, "team.user"));
  refuses({ repositories: [repository, "example"] }, "repositories[1]");
  refuses({ repositories: [{ ...repository, name: " " }] }, "repositories[0].name");
  refuses({ repositories: [{ ...repository, path: "~/example" }] }, "repositories[0].path");
  refuses({ repositories: [{ ...repository, worktreeRoot: "worktrees" }] }, "repositories[0].worktreeRoot");
  ["--all", "origin/main now", ""].forEach((defaultBase) => refuses({ repositories: [{ ...repository, defaultBase }] }, "repositories[0].defaultBase"));
  refuses({ repositories: [repository, repository] }, "repositories[1].name");
});

test("a field that doesn't exist is refused by its name", () => {
  refuses({ prot: 4317 }, "prot");
  refuses({ coder: { url: "https://example.com", path: "coder" } }, "coder.path");
  refuses({ repositories: [{ ...repository, base: "main" }] }, "repositories[0].base");
});

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const inShell = (path: string) => `'${path.replace("'", "'\\''")}'`;

function write(path: string, value: unknown): void {
  writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
  chmodSync(path, 0o644);
}

function placeOf(context: TestContext) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "agents-guild-")));
  context.after(() => rmSync(folder, { recursive: true }));
  const [shared, local] = [join(folder, "config.json"), join(folder, "config.local.json")];
  const stops = (message: string | RegExp) =>
    assert.rejects(configurationAt(shared), (error) => {
      assert.ok(error instanceof StartError, String(error));
      if (typeof message === "string") assert.equal(error.message, message);
      else assert.match(error.message, message);
      return true;
    });
  return { folder, shared, local, stops };
}

test("one file alone is read as it is, without a warning", async (context) => {
  const { shared } = placeOf(context);
  write(shared, { ...smallest, port: 5000 });
  const { configuration, files, warning } = await configurationAt(shared);
  assert.deepEqual([configuration, files, warning], [parseConfiguration({ ...smallest, port: 5000 }), [shared], null]);
});

test("each field of the local file takes the place of the shared one, inside an object too, and a list is replaced whole", async (context) => {
  const { shared, local } = placeOf(context);
  write(shared, {
    port: 5000,
    hc: "/shared/hc",
    coder: { url: "https://example.com", command: "shared" },
    agents: { droid: ["droid", "--shared"], devin: ["devin"] },
    repositories: [repository, { ...repository, name: "other" }],
    team: { folder: "/shared/team", user: "zoe", keepsAwake: false },
  });
  write(local, { port: 6000, coder: { command: "local" }, agents: { droid: ["droid"], claude: ["claude"] }, repositories: [{ ...repository, name: "mine" }], team: { folder: "/local/team" } });
  const { configuration, files } = await configurationAt(shared);
  assert.deepEqual(files, [shared, local]);
  assert.deepEqual(configuration, {
    github: null,
    port: 6000,
    allowedOrigins: ["http://127.0.0.1:6000"],
    hc: "/shared/hc",
    coder: { url: "https://example.com", command: "local" },
    agents: { droid: ["droid"], devin: ["devin"], claude: ["claude"] },
    repositories: [{ ...repository, name: "mine" }],
    team: { folder: "/local/team", user: "zoe", answersPermissions: false, answersQuestions: false, keepsAwake: false },
  });
});

test("the local file has the name of the shared one, in the same folder", () => {
  assert.equal(localPathOf("/a/config.json"), "/a/config.local.json");
  assert.equal(localPathOf("/a.b/trial"), "/a.b/trial.local");
});

test("a wrong field says in which file it is", async (context) => {
  const { shared, local, stops } = placeOf(context);
  const cases = [
    [{ ...smallest, port: "x" }, { hc: "hc" }, "shared", "port: "],
    [smallest, { port: "x" }, "local", "port: "],
    [{ ...smallest, port: 5000 }, { port: null }, "local", "port: "],
    [smallest, { prot: 1 }, "local", "prot: "],
    [{ ...smallest, prot: 1 }, {}, "shared", "prot: "],
    [{ agents: { "a.b": ["a", 1], a: ["a"] } }, { agents: { a: ["a"] } }, "shared", "agents.a.b[1]: "],
    [smallest, { agents: { devin: ["devin", 1] } }, "local", "agents.devin[1]: "],
    [{ ...smallest, team: { folder: "/a", user: "two words" } }, { team: { folder: "/b" } }, "shared", "team.user: "],
    [{ ...smallest, team: { folder: "/a" } }, { team: { folder: "b" } }, "local", "team.folder: "],
    [smallest, { team: { user: "zoe" } }, "local", "team.folder: "],
    [{ ...smallest, repositories: [repository] }, { repositories: [{ ...repository, path: "x" }] }, "local", "repositories[0].path: "],
    [{}, { hc: "hc" }, "shared", "agents: "],
  ] as const;
  for (const [one, other, file, field] of cases) {
    write(shared, one);
    write(local, other);
    await stops(new RegExp(`^${escaped(`${file === "local" ? local : shared}: ${field}`)}`));
  }
});

test("a file that isn't an object in JSON is refused by its path", async (context) => {
  const { shared, local, stops } = placeOf(context);
  for (const [text, problem] of [["{", "is not valid JSON"], ["[]", "must be an object"], ["null", "must be an object"]] as const) {
    write(shared, text);
    await stops(`${shared}: configuration: ${problem}`);
    write(shared, smallest);
    write(local, text);
    await stops(`${local}: configuration: ${problem}`);
    rmSync(local);
  }
  mkdirSync(local);
  await stops(`${local} can't be read: EISDIR.`);
});

test("both files can be links, and the local one is looked for beside the link", async (context) => {
  const { folder, shared, local, stops } = placeOf(context);
  mkdirSync(join(folder, "repository"));
  const [first, second] = [join(folder, "repository/first.json"), join(folder, "repository/second.json")];
  write(first, smallest);
  write(second, { port: 6000 });
  write(join(folder, "repository/config.local.json"), { port: 7000 });
  symlinkSync(first, shared);
  symlinkSync(second, local);
  const { configuration, files } = await configurationAt(shared);
  assert.deepEqual([configuration.port, files], [6000, [shared, local]]);
  rmSync(second);
  await stops(`${local} is a link to a file that doesn't exist.`);
  rmSync(first);
  await stops(`${shared} is a link to a file that doesn't exist.`);
});

test("the option of the network stops the start in the shared file, also with the local one", async (context) => {
  const { shared, local, stops } = placeOf(context);
  const misplaced = `${shared}: phone: opens access by the network, so it is accepted only in the file of this computer, ${local}`;
  write(shared, { ...smallest, phone: false });
  await stops(misplaced);
  write(local, { phone: true });
  await stops(misplaced);
  write(shared, smallest);
  await stops(`${local}: phone: this version of the app doesn't have this option`);
});

test("a shared file that others can change is read with a warning", async (context) => {
  const { folder, shared, local } = placeOf(context);
  const reason = `${shared}: who writes in this file chooses the programs that the app runs. Other users of this computer can change`;
  write(shared, smallest);
  for (const mode of [0o664, 0o646]) {
    chmodSync(shared, mode);
    const { configuration, warning } = await configurationAt(shared);
    assert.deepEqual([configuration, warning], [parseConfiguration(smallest), `${reason} ${shared}. Run: chmod go-w '${shared}'`]);
  }
  write(local, { port: 6000 });
  assert.equal((await configurationAt(shared)).warning, `${reason} ${shared}. Run: chmod go-w '${shared}'`);
  rmSync(local);
  chmodSync(folder, 0o775);
  assert.equal((await configurationAt(shared)).warning, `${reason} ${shared} and ${folder}. Run: chmod go-w '${shared}' '${folder}'`);
});

test("a local file that others can change stops the start, by the file, its folder or the folder of the link", async (context) => {
  const { folder, shared, local, stops } = placeOf(context);
  const real = join(folder, "it's here");
  mkdirSync(real);
  const file = join(real, "file.json");
  write(shared, smallest);
  write(file, { port: 6000 });
  symlinkSync(file, local);
  for (const [place, good, bad] of [[file, 0o644, 0o664], [file, 0o644, 0o646], [real, 0o755, 0o775], [folder, 0o700, 0o777]] as const) {
    chmodSync(place, bad);
    await stops(`${local} isn't read. Other users of this computer can change ${place}. Run: chmod go-w ${inShell(place)}`);
    chmodSync(place, good);
    assert.equal((await configurationAt(shared)).configuration.port, 6000);
  }
  chmodSync(folder, 0o1777);
  assert.equal((await configurationAt(shared)).configuration.port, 6000);
});

test("each link on the way to a file follows the same rule, also the link of a folder", async (context) => {
  const { folder, shared, local, stops } = placeOf(context);
  const [middle, end, start] = ["middle", "end", "start"].map((name) => join(folder, name)) as [string, string, string];
  [middle, end, start].forEach((path) => mkdirSync(path, { mode: 0o700 }));
  write(join(end, "x.json"), { ...smallest, port: 6000 });
  symlinkSync("../end/x.json", join(middle, "x.json"));
  symlinkSync("../end", join(middle, "folder"));
  symlinkSync("../middle/folder/../end/x.json", join(start, "dots.json"));
  symlinkSync("../middle", join(start, "folder"));
  const problem = `Other users of this computer can change ${middle}. Run: chmod go-w '${middle}'`;
  for (const target of ["middle/x.json", "middle/folder/x.json", join(middle, "x.json"), "start/dots.json", "start/folder/x.json"]) {
    write(shared, smallest);
    symlinkSync(target, local);
    assert.equal((await configurationAt(shared)).configuration.port, 6000);
    chmodSync(middle, 0o777);
    await stops(`${local} isn't read. ${problem}`);
    rmSync(local);
    rmSync(shared);
    symlinkSync(target, shared);
    const { configuration, warning } = await configurationAt(shared);
    assert.deepEqual([configuration.port, warning], [6000, `${shared}: who writes in this file chooses the programs that the app runs. ${problem}`]);
    chmodSync(middle, 0o700);
    assert.equal((await configurationAt(shared)).warning, null);
    rmSync(shared);
  }
});

test("the places of the local file are checked before it is read", async (context) => {
  const { shared, local, stops } = placeOf(context);
  write(shared, smallest);
  write(local, "{");
  chmodSync(local, 0o666);
  await stops(`${local} isn't read. Other users of this computer can change ${local}. Run: chmod go-w '${local}'`);
});

test("a file of another user is refused as the local one, and only told as the shared one", async (context) => {
  const { shared, local, stops } = placeOf(context);
  write(shared, smallest);
  write(local, {});
  assert.ok(process.getuid && process.getuid() !== 0, "root owns every file here");
  const other = process.getuid() + 1;
  const { getuid } = process;
  context.after(() => void (process.getuid = getuid));
  process.getuid = () => other;
  await stops(`${local} isn't read. ${local} belongs to another user of this computer.`);
  rmSync(local);
  assert.match((await configurationAt(shared)).warning ?? "", /belongs to another user of this computer\.$/);
});

test("the folders that the page may open are accepted only in the local file, with their real paths", async (context) => {
  const { folder, shared, local, stops } = placeOf(context);
  const team = { folder: join(folder, "team") };
  mkdirSync(join(folder, "outside"));
  const designs = realpathSync(mkdtempSync(join(tmpdir(), "agents-guild-designs-")));
  context.after(() => rmSync(designs, { recursive: true }));
  symlinkSync(designs, join(folder, "outside", "link"));
  write(shared, { ...smallest, team: { ...team, opensFolders: [designs] } });
  await stops(`${shared}: team.opensFolders: is about the folders of one computer, so it is accepted only in ${local}`);
  write(shared, { ...smallest, team });
  assert.deepEqual((await configurationAt(shared)).openFolders, []);
  const link = join(folder, "outside", "link");
  write(local, { team: { opensFolders: [`${designs}/`, link] } });
  const { openFolders, folders } = await configurationAt(shared);
  assert.deepEqual([openFolders, folders], [[{ written: designs, real: designs }, { written: link, real: designs }], [folder]]);
  assert.deepEqual(JSON.parse(readFileSync(local, "utf8")), { team: { opensFolders: [`${designs}/`, link] } });
  mkdirSync(join(designs, ".hidden"));
  mkdirSync(join(designs, "team"));
  write(join(designs, "file"), "a");
  const home = join(designs, "home");
  mkdirSync(join(home, "small"), { recursive: true });
  const { HOME } = process.env;
  context.after(() => void (process.env.HOME = HOME));
  process.env.HOME = home;
  const problems: readonly (readonly [string, string])[] = [
    [join(designs, "missing"), "isn't a folder that exists"],
    [join(designs, "file"), "isn't a folder that exists"],
    ["/", "is your home folder or one above it"],
    [home, "is your home folder or one above it"],
    [designs, "is your home folder or one above it"],
    [join(designs, ".hidden"), "has a name that begins with a dot"],
    [folder, "is a folder of the data or of the configuration"],
    [join(folder, "outside"), "is a folder of the data or of the configuration"],
  ];
  for (const [path, problem] of problems) {
    write(local, { team: { opensFolders: [join(home, "small"), path] } });
    await stops(new RegExp(`^${escaped(`${local}: team.opensFolders[1]: ${problem}`)}`));
  }
  write(local, { team: { folder: join(link, "team"), opensFolders: [join(designs, "team")] } });
  await stops(new RegExp(`^${escaped(`${local}: team.opensFolders[0]: is a folder of the data`)}`));
});

test("the file of team.setup is looked for beside the file that names it, and null in the local one turns it off", async (context) => {
  const { folder, shared, local, stops } = placeOf(context);
  const setupOf = async () => (await configurationAt(shared)).setup;
  const team = { folder: "/team" };
  write(shared, { ...smallest, team });
  assert.equal(await setupOf(), null);
  write(shared, { ...smallest, team: { ...team, setup: "setup/team.json" } });
  assert.deepEqual(await setupOf(), { written: "setup/team.json", path: `${folder}/setup/team.json` });
  write(local, { team: { setup: "/other/team.json" } });
  assert.deepEqual(await setupOf(), { written: "/other/team.json", path: "/other/team.json" });
  write(local, { team: { setup: null } });
  assert.equal(await setupOf(), null);
  write(local, { team: { setup: 3 } });
  await stops(`${local}: team.setup: must be a text that isn't empty`);
});

test("the token of GitHub is given only by the whole path of its file", () => {
  assert.deepEqual(parseConfiguration({ ...smallest, github: { tokenFile: "/home/me/token" } }).github, { tokenFile: "/home/me/token" });
  [{}, { tokenFile: "token" }, { tokenFile: "/home/me/token", address: "https://example.com" }, { token: "x" }, null].forEach((github) => assert.throws(() => parseConfiguration({ ...smallest, github }), /^ConfigurationError: github/));
});
