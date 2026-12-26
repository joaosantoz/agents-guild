import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createDroid, createDroidBot, hasEmptyBox } from "../server/adapters/harnesses/droid/agent.ts";
import { createStartQuestions, followStartQuestions } from "../server/core/team/start-questions.ts";
import { isOnlyOfTeam, isTeamKind } from "../server/main.ts";
import { createRoomMessages } from "../server/core/team/room-messages.ts";
import { createImageRules } from "../server/core/team/images-text.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { complete, deliveringWorld, interrupted } from "./delivering-world.ts";
import { png } from "./pictures.ts";

const second = 1000;
const [top, bottom] = [`╭${"─".repeat(60)}╮`, `╰${"─".repeat(60)}╯`];
const below = `? for help${" ".repeat(40)}GHOSTTY ᗣ`;
const boxWith = (rows: readonly string[], ...after: readonly string[]) => [" Auto (Med) · allow reversible commands   Example model", top, ...rows.map((row) => `│ ${row.padEnd(58)} │`), bottom, ...after].join("\n");
const empty = boxWith([">"], below);
const modelMenu = [top, "│ > Example model".padEnd(61) + "│", bottom, "  Type search   ↑↓ focus list   Enter select   Tab switch   Esc cancel"].join("\n");
const permission = ["  Execute echo example", "  > Yes, allow", "    No, cancel"].join("\n");
const trust = ["Trust this folder?", "/work/ant", "> 1. Trust this folder", "  2. Exit without trusting"].join("\n");
const login = ["Please login with your Factory account to continue.", "> Login", "  Exit"].join("\n");

type World = Awaited<ReturnType<typeof deliveringWorld>>;

async function droidWorld(context: TestContext, screen = empty): Promise<World> {
  // The made-up terminals of the tests run "claude".
  const world = await deliveringWorld(context, ["ant"], { ...deliveryRules, filesSeenBy: ["claude"] }, createDroidBot(["claude"]));
  world.terminals.screens.set(world.terminalOf(1), screen);
  return world;
}

const stateIn = (world: World) => world.sessions().stateOf(1, world.shown()[0] ?? null)?.kind;

test("only the empty box of Droid at the end of the screen can receive a message", () => {
  const hint = `> Try "Fix all lint warnings"`;
  const free = [empty, boxWith([">"]), boxWith([">"], `[⏱ 1m 2s] ${below}`), boxWith([hint], below), boxWith([`> Try "Implement a REST`, `endpoint for user data"`], below), `${boxWith(["> an old draft"], below)}\n${empty}`];
  const held = ["", permission, modelMenu, trust, login, ">", boxWith(["> draft"], below), boxWith([">", "second line"], below), boxWith([">", ""], below), boxWith([`> Try "Fix all lint errors"`], below), boxWith([`${hint} now`], below), boxWith(["> Enter to steer · Ctrl+Enter to queue"], below), boxWith(["!"], below), boxWith([">"], "  /account   Open the account"), `${empty}\n${permission}`];
  assert.deepEqual([free.map(hasEmptyBox), held.map(hasEmptyBox)], [free.map(() => true), held.map(() => false)]);
});

const hints = ["Write unit tests for this file", "Set up GitHub Actions for CI/CD", "Search the documentation for this library", "Review the changes in my current branch", "Optimize the performance of this component", "Implement a REST endpoint for user data", "How do I handle errors in async functions?", "Fix all lint warnings", "Explain how the codebase is organized", "Debug why users can't login", "Create a PR with these changes", "Add proper error handling to API calls"].map((hint) => `Try "${hint}"`);

for (const hint of [...hints, 'Type "Review this code for security issues"']) {
  test(`the first message goes to a box with the hint ${hint}`, async (context) => {
    // Between two words, and in the middle of one.
    [hint.lastIndexOf(" "), hint.lastIndexOf(" ") + 2].forEach((place) => assert.ok(hasEmptyBox(boxWith([`> ${hint.slice(0, place)}`, hint.slice(place).trim()], below))));
    const world = await droidWorld(context, boxWith([`> ${hint}`], below));
    world.fromUser("hello", 1);
    await world.look(1);
    assert.deepEqual([world.terminals.sent.length, world.states()], [1, ["sending"]]);
  });
}

for (const [name, rows] of [
  ["another text after Type", ['> Type "Review this code"']],
  ["Try in the place of Type", ['> Try "Review this code for security issues"']],
  ["the text without quotes", ["> Review this code for security issues"]],
  ["a hint and more words", ['> Type "Review this code for security issues" in server']],
  ["the start of a hint", ['> Type "Review this code for']],
  ["another space", ['> Type "Review this  code for security issues"']],
  ["a hint and an empty line", ['> Type "Review this code for security issues"', ""]],
] as const) {
  test(`a text that a person wrote holds the message, although it looks like a hint: ${name}`, async (context) => {
    const world = await droidWorld(context, boxWith(rows, below));
    world.fromUser("hello", 1);
    await world.look(1);
    await world.advance(60 * second);
    assert.deepEqual([world.terminals.sent, world.states(), world.queue().whyWaits(1).get("ant")?.kind], [[], ["waiting"], "boxMayHaveText"]);
  });
}

test("a bot begins without an id, and goes on with the one that Droid made", () => {
  const [bot, own] = [createDroidBot(["droid"]), createDroidBot(["droid", "--append-system-prompt-file", "/work/text"])];
  assert.deepEqual([bot.takesText, bot.beginCommand("ours", null, "a text"), bot.resumeCommand("one", null, "a text")], [true, ["droid", "--append-system-prompt=a text"], ["droid", "--append-system-prompt=a text", "--resume", "one"]]);
  assert.deepEqual([own.takesText, own.beginCommand("ours", null, "a text")], [false, ["droid", "--append-system-prompt-file", "/work/text"]]);
  assert.ok(bot.beginCommand("ours").length > 1);
});

test("Droid is in a team and in a new task, and the look at its box is only of the team", () => {
  assert.deepEqual(["droid", "claude", "agy", "devin"].map((kind) => [isTeamKind(kind), isOnlyOfTeam(kind)]), [[true, false], [true, true], [true, true], [false, false]]);
  assert.equal(createDroid(["droid"]).hasOpenMenu, undefined);
});

test("a message goes once to an empty box, and the next one waits for the end of the turn", async (context) => {
  const world = await droidWorld(context);
  world.fromUser("one", 1);
  world.fromUser("two", 1);
  await world.look(1);
  assert.deepEqual([world.terminals.sent.length, world.states()], [1, ["sending", "waiting"]]);
  world.receives(1);
  await world.look(1);
  await world.advance(60 * second);
  assert.equal(world.terminals.sent.length, 1);
  world.tell(1, { kind: "reply", text: "Done" }, complete);
  world.status(1, "done");
  await world.look(1);
  await world.advance(5 * second);
  assert.deepEqual([world.terminals.sent.length, world.states()], [2, ["finished", "sending"]]);
});

const imageAt = (index: number) => `00000000-0000-4000-8000-00000000000${index}`;

for (const count of [1, 3]) {
  test(`a message with ${count} ${count === 1 ? "image" : "images"} goes once to Droid, with a path in the folder of the bot for each one`, async (context) => {
    const world = await droidWorld(context);
    const { images, imagesFolder, botImagesFolder, queue } = world.team();
    const { imageLimits: limits, readsImages } = createDroidBot(["droid"]);
    assert.ok(limits && readsImages);
    world.write("update session set reads_images = 1");
    const given = Array.from({ length: count }, (_, index) => imageAt(index + 1));
    given.forEach((id) => {
      images.add({ id, type: "image/png", width: 6, height: 4, bytes: png(6, 4).length }, createHash("sha256").update(png(6, 4)).digest("hex"), 1);
      writeFileSync(join(imagesFolder, id), png(6, 4));
    });
    const message = { project: 1, to: [1], text: "what is here?", images: given, seenBy: ["claude"], limitsOfAgents: { claude: limits }, request: imageAt(9) };
    assert.deepEqual([queue.saveUserMessage(message, world.clock.now).kind, queue.saveUserMessage(message, world.clock.now).kind], ["saved", "saved"]);
    await world.look(1);
    world.receives(1);
    await world.look(1);
    world.tell(1, { kind: "reply", text: "Done" }, complete);
    world.status(1, "done");
    await world.look(1);
    await world.advance(60 * second);
    assert.deepEqual([world.terminals.sent.length, world.states()], [1, ["finished"]]);
    const text = world.terminals.sent[0]?.text ?? "";
    assert.deepEqual([...text.matchAll(/<guild-image file="([^"]+)"\/>/g)].map(([, path]) => path), given.map((id) => join(botImagesFolder, "1", `${id}.png`)));
    assert.match(text, /what is here\?/);
  });
}

for (const place of ["a direct message", "a room"] as const) {
  test(`a text and a PDF in ${place} go once to Droid, each with its name and a path in the folder of the bot`, async (context) => {
    const world = await droidWorld(context);
    const { images, imagesFolder, botImagesFolder, queue, rooms } = world.team();
    const { imageLimits: limits, readsFiles } = createDroidBot(["droid"]);
    assert.ok(limits && readsFiles);
    world.write("update session set reads_images = 1");
    const [notes, paper] = [imageAt(1), imageAt(2)];
    const kinds = [{ id: notes, type: "text/plain", name: "notes.md", ending: "md", content: "# SECRET" }, { id: paper, type: "application/pdf", name: "paper.pdf", ending: "pdf", content: "%PDF-1.7" }] as const;
    kinds.forEach(({ content, ...file }) => {
      images.add({ ...file, bytes: content.length }, createHash("sha256").update(content).digest("hex"), 1);
      writeFileSync(join(imagesFolder, file.id), content);
    });
    const given = { text: "@ant what is here?", images: [notes, paper], files: [notes, paper], request: imageAt(9) };
    const rules = createImageRules(botImagesFolder, ["claude"], { claude: limits }, ["claude"]);
    rooms.createRoom({ project: 1, name: "plans", members: [1] }, 1);
    const inRoom = createRoomMessages(rooms, () => world.clock.now, rules);
    const send = () => (place === "a room" ? inRoom.save({ ...given, room: 1, expected: [1] }) : queue.saveUserMessage({ ...given, project: 1, to: [1], seenBy: ["claude"], filesSeenBy: rules.filesSeenBy, limitsOfAgents: rules.limitsOfAgents }, world.clock.now));
    assert.deepEqual([send().kind, send().kind], ["saved", "saved"]);
    await world.look(1);
    world.receives(1);
    await world.look(1);
    world.tell(1, { kind: "reply", text: "Done" }, complete);
    world.status(1, "done");
    await world.look(1);
    await world.advance(60 * second);
    assert.deepEqual([world.terminals.sent.length, world.states()], [1, ["finished"]]);
    const text = world.terminals.sent[0]?.text ?? "";
    assert.deepEqual([...text.matchAll(/<guild-file name="([^"]+)" file="([^"]+)"\/>/g)].map(([, name, path]) => [name, path]), [["notes.md", join(botImagesFolder, "1", `${notes}.md`)], ["paper.pdf", join(botImagesFolder, "1", `${paper}.pdf`)]]);
    assert.ok(!text.includes("SECRET"));
  });
}

test("Droid takes PNG, JPEG and GIF of up to 5 MB, a text of up to 1 MB and a PDF of up to 9 MB, and opens without a rule for them", () => {
  const bot = createDroidBot(["droid"]);
  assert.deepEqual(bot.imageLimits, { types: ["image/png", "image/jpeg", "image/gif"], mostBytes: 5_242_880, mostBytesOfFile: { "text/plain": 1_048_576, "application/pdf": 9_437_184 } });
  assert.equal(bot.readsFiles, true);
  assert.deepEqual(bot.beginCommand("ours", null, null, "/t/images/bots/1"), bot.beginCommand("ours"));
  assert.deepEqual(bot.resumeCommand("one", null, null, "/t/images/bots/1"), bot.resumeCommand("one"));
});

for (const [name, screen] of [["a menu", modelMenu], ["a text in the box", boxWith(["> draft"], below)], ["a permission", permission]] as const) {
  test(`with ${name}, nothing is typed also when hc says "done", and the page says why`, async (context) => {
    const world = await droidWorld(context, screen);
    world.status(1, "done");
    world.fromUser("hello", 1);
    await world.look(1);
    await world.advance(60 * second);
    assert.deepEqual([world.terminals.sent, world.states(), stateIn(world)], [[], ["waiting"], "asking"]);
    assert.equal(world.queue().whyWaits(1).get("ant")?.kind, "boxMayHaveText");
    world.terminals.screens.set(world.terminalOf(1), empty);
    await world.advance(6 * second);
    assert.deepEqual([world.terminals.sent.length, world.states()], [1, ["sending"]]);
  });
}

test("a permission that hc knows holds the message too", async (context) => {
  const world = await droidWorld(context);
  world.status(1, "blocked");
  world.fromUser("hello", 1);
  await world.look(1);
  await world.advance(60 * second);
  assert.deepEqual([world.terminals.sent, world.queue().whyWaits(1).get("ant")?.kind], [[], "questionOpen"]);
});

test("after a Stop the next message waits, and it isn't joined to the text that came back to the box", async (context) => {
  const world = await droidWorld(context);
  world.fromUser("one", 1);
  await world.look(1);
  world.receives(1);
  await world.look(1);
  world.fromUser("two", 1);
  world.boxes.of = () => ({ wasStopped: true, hasTypedText: false, uses: 1 });
  world.terminals.screens.set(world.terminalOf(1), boxWith(["> came back"], below));
  world.tell(1, interrupted);
  world.status(1, "idle");
  await world.look(1);
  await world.advance(60 * second);
  assert.deepEqual([world.terminals.sent.length, world.states()], [1, ["interrupted", "waiting"]]);
  // The user says that the box is empty, and it isn't.
  world.boxes.of = () => ({ wasStopped: false, hasTypedText: false, uses: 1 });
  world.team().queue.emptyBox(1);
  await world.look(1);
  await world.advance(60 * second);
  assert.equal(world.terminals.sent.length, 1);
  world.terminals.screens.set(world.terminalOf(1), empty);
  await world.advance(6 * second);
  assert.deepEqual([world.terminals.sent.length, world.states()], [2, ["interrupted", "sending"]]);
});

test("a restart between the message and the id sends nothing twice, and the bot goes on in the conversation of Droid", async (context) => {
  const world = await droidWorld(context);
  const { find } = world.conversations;
  world.conversations.find = async (...asked) => {
    const found = await find(...asked);
    return found && { ...found, conversation: "made by droid" };
  };
  world.fromUser("hello", 1);
  await world.look(1);
  await world.stop();
  await world.start();
  await world.advance(second);
  world.receives(1);
  await world.lookAtAll();
  await world.advance(30 * second);
  assert.deepEqual([world.terminals.sent.length, world.states()], [1, ["arrived"]]);
  world.terminals.finish(world.terminalOf(1), { reason: "serverDied", exitCode: null });
  await world.sessions().look(1);
  assert.deepEqual(world.terminals.opened.map(({ command }) => command), [["claude", "--append-system-prompt=", "--resume", "made by droid"]]);
});

async function opening(context: TestContext, screen: string) {
  const world = await droidWorld(context, screen);
  const { startQuestion } = createDroidBot(["claude"]);
  const program = { agent: createDroidBot(["claude"]), conversations: world.conversations };
  const startQuestions = createStartQuestions();
  const address = world.terminalOf(1);
  world.terminals.change(address, { status: null, turn: 0 });
  let changes = 0;
  const follower = followStartQuestions({ startQuestions, sessions: world.team().sessions, programs: new Map([["claude", program]]), terminals: world.terminals, listed: () => world.terminals.live(), after: world.after, onChange: () => void (changes += 1), onError: () => assert.fail() });
  context.after(follower.stop);
  follower.start();
  await world.settle();
  const seen = () => world.sessions().stateOf(1, startQuestions.shownIn(world.terminals.live())[0] ?? null);
  return { world, address, seen, startQuestion, changes: () => changes };
}

for (const [question, screen] of [["folderTrust", trust], ["login", login]] as const) {
  test(`the bot waits for the user while Droid asks at the start: ${question}`, async (context) => {
    const { world, address, seen, changes } = await opening(context, screen);
    world.fromUser("hello", 1);
    await world.look(1);
    await world.advance(120 * second);
    assert.deepEqual([seen(), changes(), world.terminals.sent], [{ kind: "asking", question }, 1, []]);
    world.terminals.screens.set(address, empty);
    world.status(1, "idle");
    // What hc says counts at once, before the screen is read again.
    assert.equal(seen()?.kind, "ready");
    await world.look(1);
    await world.advance(6 * second);
    assert.deepEqual([seen(), world.terminals.sent.length], [{ kind: "ready" }, 1]);
    const { screensRead } = world.terminals;
    await world.advance(60 * second);
    assert.equal(world.terminals.screensRead, screensRead);
  });
}

test("a start without a question, or with a new terminal, says nothing of an old one", async (context) => {
  const { world, address, seen } = await opening(context, "Example of a start");
  assert.deepEqual(seen(), { kind: "starting" });
  world.terminals.screens.set(address, trust);
  await world.advance(5 * second);
  assert.equal(seen()?.kind, "asking");
  world.terminals.screens.set(address, "Example of a start");
  await world.advance(5 * second);
  assert.equal(seen()?.kind, "starting");
});
