// node later-texts-with-claude-code.mjs CASES: the text of a turn begun by the end of a work enters the room once, also when the server stops, and never when that turn fails or is interrupted.
// Cases: one, two, direct, failure, stop, crash and interruption, in this order. Without any, all of them run.
import { randomUUID } from "node:crypto";
import { pause } from "./session.mjs";
import { openWorld, screenOf, startServer, terminalOf, until } from "./team-with-claude-code.mjs";

const mostAnswers = 60;
const plan = { room: [], later: [], hold: null, isFailing: false };
let given = 0;
let isDirect = false;
let server = null;

const command = (seconds) => ({ start: { type: "tool_use", id: `toolu_${randomUUID().replaceAll("-", "")}`, name: "Bash", input: {} }, delta: { type: "input_json_delta", partial_json: JSON.stringify({ command: `sleep ${seconds}`, description: "Made-up tests", run_in_background: true }) }, reason: "tool_use" });
const world = await openWorld("hc", ["ant", "bay"], async (text, hasResult) => {
  given += 1;
  if (given > mostAnswers) throw new Error("too many answers");
  // After a failure, Claude Code gives the model the old notice and the new message together.
  if (text.lastIndexOf("<task-notification>") > text.lastIndexOf("<guild id=")) {
    while (plan.hold && !plan.hold.isOver) await pause(50);
    if (plan.isFailing) return null;
    return plan.later.length ? plan.later.shift() : "one more later text";
  }
  if (text.includes("You are bay, in the room")) return "PASS";
  if ((hasResult && !isDirect) || text.includes("You are ant, in the room")) {
    const next = plan.room.shift() ?? "PASS";
    return typeof next === "number" ? command(next) : next;
  }
  if (hasResult) return "first of the direct one";
  return text.includes("direct work") ? command(4) : "private answer";
}, { user: "zoe", allow: ["Bash(sleep:*)"] });

const { rows } = world;
let wrong = 0;
const texts = () => rows("select message.id, text, quoted, depth from message join bot on bot.id = author_bot where room is not null and bot.name = 'ant' order by message.id");
const waits = () => rows("select 1 from left_work where done_ms is null").length;
const isQuiet = () => rows("select 1 from delivery where ended_ms is null").length === 0;
const notices = () => world.api.seen.filter((text) => text.includes("<task-notification>")).length;
const ask = (text) => server.postTo("rooms/1/messages", { id: randomUUID(), text: `@ant ${text}`, bots: [1] });
const check = (what, isRight, found) => {
  if (!isRight) wrong += 1;
  console.log(`${isRight ? "right" : "WRONG"} ${what}: ${JSON.stringify(found)}`);
};
const begin = async (seconds, first, later) => {
  const before = texts().length;
  const known = notices();
  plan.room.push(...seconds, first);
  plan.later.push(...later);
  await ask(first);
  await until(`the answer ${first}`, () => texts().length === before + 1, 30_000);
  return { newTexts: () => texts().slice(before).map(({ text }) => text), hasNotice: () => notices() > known };
};
const ending = () => until("the end of the waits", () => waits() === 0 && isQuiet(), 50_000);
const stop = async (signal) => {
  server.child.kill(signal);
  await server.died;
};
const startAgain = async () => {
  server = await startServer(world);
  await until("hc", () => server.isConnected());
};

const cases = {
  one: async () => {
    const one = await begin([8], "first of one", ["later of one, @bay look\n\n@zoe may I merge?"]);
    await server.write(1, "a direct message");
    await ending();
    check("one text, and not the direct message", one.newTexts().join() === "first of one,later of one, @bay look\n\n@zoe may I merge?", one.newTexts());
    const [first, later] = texts();
    check("it quotes the first answer, one deeper", later.quoted === first.id && later.depth === first.depth + 1, [first, later]);
    check("the bot that it calls receives the quote", world.received("bay").some((text) => text.includes("<guild-quote") && text.includes("first of one")), rows("select state from delivery where bot = 2"));
    check("the question goes to the user", rows("select 1 from user_call").length === 1, rows("select paragraph from user_call"));
  },
  two: async () => {
    const two = await begin([4, 4], "first of two", ["later of two"]);
    await ending();
    await pause(2000);
    check("two works that end together repeat nothing", two.newTexts()[1] === "later of two" && new Set(two.newTexts()).size === two.newTexts().length, two.newTexts());
  },
  direct: async () => {
    const before = texts().length;
    isDirect = true;
    plan.later.push("later of the direct one\n\n@zoe may I go?");
    await server.write(1, "direct work");
    await until("the direct answer", () => waits() === 1, 30_000);
    await ending();
    isDirect = false;
    const saved = rows("select text from message where room is null and author = 'bot' and text like '%direct one%' order by id").map(({ text }) => text);
    check("the later text of a direct message", saved.join() === "first of the direct one,later of the direct one\n\n@zoe may I go?" && texts().length === before, saved);
    check("its question goes to the user", rows("select 1 from user_call where paragraph = '@zoe may I go?'").length === 1, rows("select paragraph from user_call"));
  },
  failure: async () => {
    plan.isFailing = true;
    const failing = await begin([4], "first of the failure", []);
    await ending();
    await pause(3000);
    plan.isFailing = false;
    check("a later turn that fails", failing.hasNotice() && failing.newTexts().length === 1, failing.newTexts());
  },
  stop: async () => {
    const away = await begin([4], "first of the stop", ["later of the stop"]);
    await stop("SIGTERM");
    await until("the later turn without the server", away.hasNotice);
    await pause(1500);
    await startAgain();
    await ending();
    check("the turn ended without the server", away.newTexts().join() === "first of the stop,later of the stop", away.newTexts());
  },
  crash: async () => {
    plan.hold = { isOver: false };
    const middle = await begin([4], "first of the crash", ["later of the crash"]);
    await until("the later turn", middle.hasNotice);
    await pause(1000);
    await stop("SIGKILL");
    await startAgain();
    await pause(3000);
    plan.hold.isOver = true;
    await ending();
    await stop("SIGKILL");
    await startAgain();
    await pause(7000);
    check("the server crashed in the middle of the turn, and again after the text", middle.newTexts().join() === "first of the crash,later of the crash", middle.newTexts());
  },
  interruption: async () => {
    plan.hold = { isOver: false };
    const interrupted = await begin([4], "first of the interruption", ["never said"]);
    await until("the later turn", interrupted.hasNotice);
    const terminal = await server.openTerminal(terminalOf(world, 1));
    await pause(1000);
    await terminal.type("\u001b");
    await pause(1500);
    plan.hold.isOver = true;
    await ending();
    await pause(3000);
    check("a later turn that is interrupted", interrupted.newTexts().length === 1 && world.received("ant").some((text) => text.includes("interrupted by user")), interrupted.newTexts());
  },
};
const chosen = process.argv.slice(2);

try {
  await startAgain();
  await server.post("projects", { name: "one", cardPrefix: "ONE" });
  for (const name of world.names) await server.post("bots", { project: 1, name, agent: "claude", folder: `${world.root}/${name}`, description: "", reusesFolder: false });
  for (const bot of [1, 2]) await server.post(`bots/${bot}/start`);
  await until("two bots", () => (server.team()?.bots ?? []).filter(({ state }) => state.kind === "ready").length === 2, 40_000);
  await server.postTo("rooms", { project: 1, name: "plans", members: [1, 2] });

  for (const [name, run] of Object.entries(cases)) if (!chosen.length || chosen.includes(name)) await run();
  console.log(`${wrong} wrong; ${given} answers of the model; log: ${server.log().split("\n").filter((line) => line && !/ (GET|POST) /.test(line)).join(" | ")}`);
} catch (error) {
  console.log("FAILED", error.message, JSON.stringify(rows("select * from left_work")), JSON.stringify(rows("select id, bot, state, reason from delivery")), screenOf(world, 1), server?.log());
} finally {
  if (plan.hold) plan.hold.isOver = true;
  await stop("SIGTERM");
  world.session.end();
  world.api.close();
}
