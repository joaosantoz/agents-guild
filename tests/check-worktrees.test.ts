import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createCheckRunner } from "../server/adapters/checks/runner.ts";
import { createRepositoryLinks } from "../server/adapters/git/repository-links.ts";
import { createCheckRuns } from "../server/core/team/check-runs.ts";
import { createCheckWorktrees, type FoundWorktree } from "../server/core/team/check-worktrees.ts";
import { checkText, nextCheck, savedText } from "../web/board/check-text.ts";
import { nextCommand } from "../web/board/work.ts";
import { cardKey, checking, failedWith, passed } from "./check-world.ts";
import { complete } from "./delivering-world.ts";
import { createRepository } from "./repositories.ts";
import { temporaryFolder } from "./team-folders.ts";

const { identityOf } = createCheckRunner({ environment: {} });

function repositoryIn(folder: string) {
  mkdirSync(folder, { recursive: true });
  const { git, path } = createRepository(folder);
  return { git, path: realpathSync.native(path) };
}

function place(context: TestContext, environment: NodeJS.ProcessEnv = process.env, limitMilliseconds?: number) {
  const root = realpathSync.native(temporaryFolder(context));
  const { git, path: repository } = repositoryIn(join(root, "one"));
  const tree = join(root, "tree");
  git("worktree", "add", "-q", "-b", "side", tree);
  const bots = [repository];
  const problems: unknown[] = [];
  const worktrees = createCheckWorktrees({
    links: createRepositoryLinks({ environment, ...(limitMilliseconds !== undefined && { limitMilliseconds }) }),
    runner: { identityOf },
    botFolders: () => bots,
    teamFolder: join(root, "data"),
    onError: (error) => void problems.push(error),
  });
  const find = async (path: string) => {
    const found = await worktrees.find(repository, path);
    return found.kind === "worktree" ? found.folder : found.kind;
  };
  return { root, git, repository, tree, bots, problems, worktrees, find };
}

test("a worktree of the repository is accepted by its real path, and the folder of the bot counts as none", async (context) => {
  const { root, repository, tree, worktrees, find, problems } = place(context);
  symlinkSync(tree, join(root, "link"));
  symlinkSync(repository, join(root, "own"));
  assert.deepEqual(await worktrees.find(repository, join(root, "link")), { kind: "worktree", folder: tree, identity: identityOf(tree) });
  assert.deepEqual([await find(tree), await find(repository), await find(join(root, "own")), problems], [tree, "own", "own", []]);
});

test("a folder that isn't a worktree of this repository is refused", async (context) => {
  const { root, git, tree, find } = place(context);
  const other = repositoryIn(join(root, "two"));
  other.git("worktree", "add", "-q", "-b", "side", join(root, "other"));
  mkdirSync(join(tree, "inside"));
  mkdirSync(join(root, "plain"));
  for (const path of [other.path, join(root, "other"), join(tree, "inside"), join(root, "plain")]) assert.equal(await find(path), "notAWorktree", path);
  assert.equal(await find(join(root, "missing")), "worktreeNotFound");
  git("worktree", "remove", tree);
  assert.equal(await find(tree), "worktreeNotFound");
  mkdirSync(tree);
  assert.equal(await find(tree), "notAWorktree");
});

test("the link has to hold in both directions", async (context) => {
  const { root, git, repository, tree, find } = place(context);
  const link = readFileSync(join(tree, ".git"), "utf8");
  mkdirSync(join(root, "claims"));
  writeFileSync(join(root, "claims", ".git"), link);
  assert.equal(await find(join(root, "claims")), "notAWorktree", "git doesn't list it");
  const inside = join(repository, "inside");
  git("worktree", "add", "-q", "--detach", inside);
  assert.equal(await find(inside), inside);
  rmSync(join(inside, ".git"));
  assert.equal(await find(inside), "notAWorktree", "without its link, git takes it for a folder of the repository");
  rmSync(join(tree, ".git"));
  assert.equal(await find(tree), "notAWorktree", "git lists it as prunable, and it doesn't point back");
  const other = repositoryIn(join(root, "two"));
  other.git("worktree", "add", "-q", "-b", "side", join(root, "other"));
  writeFileSync(join(tree, ".git"), readFileSync(join(root, "other", ".git")));
  assert.equal(await find(tree), "notAWorktree", "it points to another repository");
});

test("a path that isn't whole, or has a character that doesn't show, is refused before git looks", async (context) => {
  const { root, tree, find, problems } = place(context);
  for (const path of ["tree", "", `${tree}\n`, `${tree}\u001b[1m`, `${tree}\u2028`, `/${"x".repeat(5000)}`]) assert.equal(await find(path), "badPath");
  mkdirSync(join(root, "a\nb"));
  symlinkSync(join(root, "a\nb"), join(root, "good"));
  assert.deepEqual([await find(join(root, "good")), problems], ["badPath", []]);
});

test("the folder of another bot and the data of the app are refused, also when they are inside the worktree", async (context) => {
  const { root, git, tree, bots, find } = place(context);
  bots.push(tree);
  assert.equal(await find(tree), "worktreeOfOtherBot");
  bots[1] = join(tree, "app");
  mkdirSync(join(tree, "app"));
  assert.equal(await find(tree), "worktreeOfOtherBot");
  for (const path of [join(root, "data"), join(root, "data", "below")]) {
    git("worktree", "add", "-q", "--detach", path);
    assert.equal(await find(path), "worktreeWithTeamData");
    git("worktree", "remove", path);
  }
});

test("a worktree inside the folder of another bot is refused, also by a link or with other letters", async (context) => {
  const { root, git, tree, bots, find } = place(context);
  const other = join(root, "Other");
  mkdirSync(other);
  symlinkSync(other, join(root, "link"));
  const inside = join(other, "inside");
  git("worktree", "add", "-q", "--detach", inside);
  assert.equal(await find(inside), inside);
  for (const folder of [other, join(root, "link")]) {
    bots[1] = folder;
    for (const path of [inside, join(root, "link", "inside")]) assert.equal(await find(path), "worktreeOfOtherBot", `${path} in ${folder}`);
  }
  assert.equal(await find(tree), tree, "one beside it is still accepted");
  const sameInTheSystem = existsSync(join(root, "OTHER"));
  assert.equal(await find(join(root, "OTHER", "INSIDE")), sameInTheSystem ? "worktreeOfOtherBot" : "worktreeNotFound");
  bots[1] = join(root, "OTHER");
  assert.equal(await find(inside), sameInTheSystem ? "worktreeOfOtherBot" : inside);
});

test("a worktree that contains the folder of the bot itself is accepted", async (context) => {
  const { git, tree, bots, worktrees } = place(context);
  const own = join(tree, "own");
  git("worktree", "add", "-q", "--detach", own);
  bots[0] = own;
  assert.equal((await worktrees.find(own, tree)).kind, "worktree");
});

test("git doesn't receive the variables of the server, and runs no program of the repository", async (context) => {
  const { root, git, tree, find } = place(context, { ...process.env, GIT_DIR: "/nowhere", GIT_WORK_TREE: "/nowhere" });
  const program = join(root, "program");
  writeFileSync(program, `#!/bin/sh\ntouch ${join(root, "ran")}\n`);
  chmodSync(program, 0o755);
  git("config", "core.fsmonitor", program);
  assert.deepEqual([await find(tree), existsSync(join(root, "ran"))], [tree, false]);
});

test("a git that fails or takes too long never accepts a worktree", async (context) => {
  const empty = realpathSync.native(temporaryFolder(context));
  const missing = place(context, { PATH: empty });
  assert.deepEqual([await missing.find(missing.tree), missing.problems.length], ["notAWorktree", 1]);
  writeFileSync(join(empty, "git"), "#!/bin/sh\nexec /bin/sleep 20\n");
  chmodSync(join(empty, "git"), 0o755);
  const slow = place(context, { PATH: empty }, 200);
  assert.deepEqual([await slow.find(slow.tree), slow.problems.length], ["notAWorktree", 1]);
});

const tree = (folder = "/trees/one", identity = `9 ${folder}`) => ({ kind: "worktree", folder, identity }) as const;

// The result says a worktree that is really there, so only what the server finds later is pretended.
async function inWorktree(context: TestContext, cards = 1) {
  const world = await checking(context, cards, { allowsWorktree: true });
  const folders = Array.from({ length: cards }, () => join(realpathSync.native(temporaryFolder(context)), "tree"));
  folders.forEach((folder) => mkdirSync(folder));
  const treeOf = (card = 1) => tree(folders[card - 1], identityOf(folders[card - 1] ?? "") ?? assert.fail());
  let found: FoundWorktree | null = null;
  world.worktrees.find = async (_, path) => found ?? tree(path, identityOf(path) ?? "");
  const done = async (card = 1) => {
    world.gives("done", "It works", { run: card, card, worktree: treeOf(card) });
    await world.ends(complete);
    world.checks().look();
    await world.settle();
  };
  return { ...world, folders, treeOf, done, finds: (next: FoundWorktree | null) => void (found = next) };
}

const needsUser = "needs user";

test("a result with a worktree runs the command there, and the card and the history say its real path", async (context) => {
  const world = await inWorktree(context);
  await world.done();
  const { folder, identity } = world.treeOf();
  assert.deepEqual(world.last().request, { command: "npm test", folder, folderIdentity: identity });
  world.begins();
  await world.last().end(passed);
  const run = world.team().works.works({ project: 1 })[0]?.check;
  assert.deepEqual([run?.folder, run?.isWorktree, world.place(), world.runState()], [folder, true, "done", ["done"]]);
  assert.ok(world.team().board.history(cardKey()).some(({ field, reason }) => field === "check_run" && reason === `In the worktree ${folder}`));
});

test("a worktree that isn't the same right before the command leaves the card to the user, and nothing runs", async (context) => {
  const cases: readonly (readonly [string, FoundWorktree | null, (folder: string) => void])[] = [
    ["folder changed", { kind: "notAWorktree" }, () => undefined],
    ["folder changed", { kind: "own" }, () => undefined],
    ["folder not found", null, (folder) => rmSync(folder, { recursive: true })],
    ["folder changed", null, (folder) => {
      renameSync(folder, `${folder}-away`);
      symlinkSync(`${folder}-away`, folder);
    }],
  ];
  for (const [ending, found, change] of cases) {
    const world = await inWorktree(context);
    world.gives("done", "It works", { worktree: world.treeOf() });
    await world.ends(complete);
    change(world.folders[0] ?? assert.fail());
    world.finds(found);
    world.checks().look();
    await world.settle();
    assert.deepEqual([world.commands.length, world.checkStates(), world.runState(), world.place()], [0, [`did not run: ${ending}`], [needsUser], "doing"]);
  }
});

test("a permission that the user takes out during the run counts only for the next one", async (context) => {
  const world = await inWorktree(context);
  world.saveCheck("npm test", 1, 1, false);
  await world.done();
  assert.equal(world.last().request.folder, world.folders[0]);
  await world.last().end({ kind: "cut" });
  assert.ok(world.team().board.check(cardKey())?.allowsWorktree === false);
  assert.equal(world.runAgain(), "worktreeNotAllowed");
  assert.equal(world.commands.length, 1);
  world.saveCheck("npm run lint", 1, 1, true);
  assert.equal(world.runAgain(), "asked");
  await world.settle();
  assert.deepEqual([world.last().request.command, world.last().request.folder], ["npm run lint", world.folders[0]]);
});

test("two cards with two worktrees of the same repository are checked at the same time", async (context) => {
  const world = await inWorktree(context, 2);
  world.gives("done", "One", { run: 1, card: 1, worktree: world.treeOf(1) });
  await world.ends(complete);
  await world.receives();
  world.gives("done", "Two", { run: 2, card: 2, worktree: world.treeOf(2) });
  await world.ends(complete);
  world.checks().look();
  await world.settle();
  assert.deepEqual(world.commands.map(({ request }) => request.folder), world.folders);
  assert.deepEqual(world.checkStates(), ["running", "running"]);
});

test("two cards with the same worktree are checked one after the other", async (context) => {
  const world = await inWorktree(context, 2);
  world.gives("done", "One", { run: 1, card: 1, worktree: world.treeOf(1) });
  await world.ends(complete);
  await world.receives();
  world.gives("done", "Two", { run: 2, card: 2, worktree: world.treeOf(1) });
  await world.ends(complete);
  world.checks().look();
  await world.settle();
  assert.deepEqual(world.checkStates(), ["running", "waiting"]);
  await world.last().end(passed);
  assert.deepEqual([world.checkStates(), world.last().request.folder], [["passed", "running"], world.folders[0]]);
});

test("a stop while the worktree is looked at starts nothing, and a server that stops leaves the Check waiting", async (context) => {
  const world = await inWorktree(context);
  const first = Promise.withResolvers<FoundWorktree>();
  let looks = 0;
  world.worktrees.find = () => {
    looks += 1;
    return first.promise;
  };
  world.gives("done", "It works", { worktree: world.treeOf() });
  await world.ends(complete);
  world.checks().look();
  world.checks().look();
  assert.deepEqual([looks, world.checkStates()], [1, ["waiting"]], "one look at a time");
  const stopping = world.checks().stop();
  first.resolve(world.treeOf());
  await stopping;
  assert.deepEqual([world.commands.length, world.checkStates()], [0, ["waiting"]]);
  const second = Promise.withResolvers<FoundWorktree>();
  world.worktrees.find = () => second.promise;
  await world.startsAgain();
  world.checks().stopCheck(cardKey(), 1);
  second.resolve(world.treeOf());
  await world.settle();
  assert.deepEqual([world.commands.length, world.checkStates()], [0, ["stopped"]]);
});

test("a result can have a worktree only when the user allowed it at the start, and only with done", async (context) => {
  const without = await checking(context);
  assert.equal(without.give("done", "x", { worktree: { kind: "notLooked" } }).kind, "worktreeNotAllowed");
  without.saveCheck("npm test", 1, 1, true);
  assert.equal(without.give("done", "x", { worktree: tree() }).kind, "worktreeNotAllowed", "allowed after the start");
  assert.deepEqual([without.outcomes(), without.runState()], [[], ["open"]]);
  const allowed = await inWorktree(context);
  const base = allowed.team().board.check(cardKey())?.folder;
  assert.deepEqual(allowed.give("done", "x", { worktree: { kind: "notLooked" } }), { kind: "lookAtWorktree", base });
  assert.equal(allowed.give("not finished", "x", { worktree: { kind: "notLooked" } }).kind, "worktreeOnlyWithDone");
  assert.equal(allowed.give("done", "x", { worktree: { kind: "own" } }).kind, "saved");
  assert.deepEqual(allowed.rows("select worktree from card_result"), [[null]]);
});

const texts = (rows: (sql: string) => readonly unknown[]) => rows("select text from message where run is not null order by id").flat().map(String);

test("every message of a run shows how to say the worktree, only when the user allowed it", async (context) => {
  const world = await inWorktree(context);
  await world.done();
  await world.last().end(failedWith(1), "boom");
  await world.receives();
  world.gives("needs user", "Which one?");
  await world.ends(complete);
  assert.equal(world.answer("This one").kind, "answered");
  assert.equal(texts(world.rows).length, 3);
  texts(world.rows).forEach((text) => assert.match(text, /^\/t\/bin\/guild card result ONE-1 --run 1 done "What you did" --worktree \/path\/of\/the\/worktree$/m));
  assert.match(texts(world.rows)[1] ?? "", new RegExp(`ran in ${world.folders[0]}, the worktree that you gave`));
  const silent = await checking(context, 1, { allowsWorktree: true, reminds: true });
  await silent.ends(complete);
  await silent.advance(60_000);
  assert.match(texts(silent.rows).at(-1) ?? "", /You ended your turn without a result[^]*\n\/t\/bin\/guild card result ONE-1 --run 1 done "What you did" --worktree/);
  const without = await checking(context);
  texts(without.rows).forEach((text) => assert.doesNotMatch(text, /worktree/));
});

test("a new start says where the last Check ran", async (context) => {
  const world = await inWorktree(context);
  await world.done();
  world.begins();
  await world.last().end({ kind: "cut" });
  world.startCard(1);
  assert.match(texts(world.rows).at(-1) ?? "", new RegExp(`After this result, the Check of the user was interrupted.* Its worktree was ${world.folders[0]}\\.`));
});

test("the page says before the click where the Check runs again", async (context) => {
  const world = await inWorktree(context);
  const [folder] = world.folders;
  const shown = (allowsWorktree: boolean, isWorktree: boolean) =>
    nextCommand(
      nextCheck({ kind: "read", check: { id: 9, command: "npm test", folder: "/work/maple", allowsWorktree, createdAtMilliseconds: 1, state: "ready" }, place: { kind: "noBot" } }),
      { run: 1, delivery: 1, bot: { id: 1, name: "maple", isRemoved: false }, kind: "checkDidNotRun", endedAtMilliseconds: 1, reason: { kind: "folderChanged" }, worktree: isWorktree ? (folder ?? "") : null, result: "x" },
      "maple",
    )?.place;
  assert.equal(shown(true, true), `In the worktree ${folder}. The folder of the bot isn't checked.`);
  assert.match(shown(false, true) ?? "", /this Check doesn't allow one/);
  assert.equal(shown(true, false), "In /work/maple. Work in a worktree isn't checked.");
  const run = { check: 1, command: "npm test", folder: "/trees/one", isWorktree: true, startedAtMilliseconds: 1, endedAtMilliseconds: 2, mayBeOpen: false, output: "" };
  const base = { run: 1, delivery: 1, bot: { id: 1, name: "maple", isRemoved: false }, endedAtMilliseconds: 1, result: "x" };
  assert.equal(checkText({ ...base, kind: "donePassed", check: run }, 5)?.place, "In the worktree /trees/one. The folder of the bot isn't checked.");
  assert.match(checkText({ ...base, kind: "checkDidNotRun", reason: { kind: "folderChanged" }, worktree: "/trees/one" }, 5)?.notes[0] ?? "", /couldn't confirm that \/trees\/one is still the worktree/);
  const seen = { kind: "folder", folder: "/work/maple", identity: "1 /work/maple", touchesTeamData: false, isRepository: true, path: "/bin" } as const;
  assert.match(savedText({ check: { id: 1, command: "npm test", folder: "/work/maple", allowsWorktree: true, createdAtMilliseconds: 1, state: "ready" }, place: seen }, "maple").place ?? "", /or in the worktree that maple gives/);
});

test("the real command runs in the real worktree, and not in the folder of the bot", async (context) => {
  const world = await checking(context, 1, { check: "pwd -P > where", allowsWorktree: true });
  const { worktrees, tree: folder, repository, find } = place(context);
  assert.equal(await find(folder), folder);
  const found = await worktrees.find(repository, folder);
  const runner = createCheckRunner({ environment: process.env, graceMilliseconds: 200 });
  const problems: unknown[] = [];
  const checks = createCheckRuns({ store: world.team().board, team: "/t/bin/guild", runner, worktrees: { find: (_, path) => worktrees.find(repository, path) }, now: () => 5, after: () => () => undefined, onChange: () => undefined, onError: (error) => void problems.push(error) });
  world.gives("done", "It works", { worktree: found.kind === "worktree" ? found : assert.fail(found.kind) });
  await world.ends(complete);
  checks.look();
  while (world.checkStates()[0] === "waiting" || world.checkStates()[0] === "running") await new Promise((resolve) => setTimeout(resolve, 20));
  await checks.stop();
  assert.deepEqual([world.checkStates(), readFileSync(join(folder, "where"), "utf8"), existsSync(join(world.placeOf(1), "where")), problems], [["passed"], `${folder}\n`, false, []]);
});
