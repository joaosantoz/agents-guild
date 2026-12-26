// node messages-during-a-turn.mjs CASE: what happens to a message that is sent while Claude Code works?
// Cases: moments, stop, crash, size-tool, size-answer, box-tool, box-answer.
import { createClaude } from "../../server/adapters/claude/agent.ts";
import { createClaudeConversations } from "../../server/adapters/claude/conversations.ts";
import { withoutPasteMarks } from "../../server/adapters/claude/pasted.ts";
import { textToSend } from "../../server/core/team/text.ts";
import { pause } from "./session.mjs";
import { openTurns, says, sleeps, until, uses } from "./turn-session.mjs";

const [name] = process.argv.slice(2);
const agent = createClaude(["claude"]);
const world = await openTurns();
const conversations = createClaudeConversations(world.home);
const show = (what, value) => console.log(`${what}: ${JSON.stringify(value)}`);
const letterOf = (mark, text = "A correction") => textToSend(text, { mark, from: "user" });
const placeOf = async (mark) => (await conversations.earlyPlaceOf(world.work, world.conversation(), mark, null)).kind;
const sendNow = (mark, text) => world.send(letterOf(mark, text), "--if", "working");
const question = { questions: [{ question: "Which color?", header: "Color", multiSelect: false, options: [{ label: "Red", description: "a" }, { label: "Blue", description: "b" }] }] };

async function afterAll(mark) {
  await world.quiet();
  await until(() => world.timesOf(mark), 3000);
  return { times: world.timesOf(mark), lines: world.linesOf(mark), place: await placeOf(mark) };
}

const moments = {
  "during a tool": [[sleeps(6), says("after")]],
  "during the last answer": [[says("the end", 5)]],
  "before a permission opens": [[uses("Bash", { command: "touch made", description: "Made-up work" }, 4), says("after")], ["enter"]],
  "before a question opens": [[uses("AskUserQuestion", question, 4), says("after")], ["enter"]],
};

// Many lines, accents and an emoji, always with the same count of characters.
const textOf = (count) => Array.from({ length: Math.ceil(count / 40) }, (_, line) => `line ${line}, a ação não está pronta 🥨 ok`).join("\n").slice(0, count - 1).toWellFormed().padEnd(count, ".");

async function size(mark, plan, count) {
  await world.begin(...plan);
  const text = textOf(count);
  const sent = await sendNow(mark, text);
  await pause(700);
  const label = world.screen().split("\n").filter((line) => /pasted text/i.test(line)).map((line) => line.trim().slice(0, 100));
  const result = await afterAll(mark);
  const received = withoutPasteMarks(world.model.requests.findLast((all) => all.includes(`<guild id="${mark}"`)) ?? "");
  show(`${count} characters`, { sent, isWhole: received.includes(letterOf(mark, text)), wasWrapped: (world.model.requests.at(-1) ?? "").includes("<pasted_content"), label, ...result });
}

const seen = () => {
  const screen = world.screen();
  return { status: world.status(), isEmpty: agent.hasEmptyBox(screen), hasMenu: agent.hasOpenMenu(screen), end: screen.trimEnd().split("\n").slice(-7).map((line) => line.trimEnd().slice(0, 60)) };
};
const typeWord = () => world.keys(..."draft");
const clearBox = async () => {
  for (let count = 0; count < 6; count += 1) world.keys("ctrl+u");
  await pause(300);
};

async function box(plan) {
  const boxes = {
    "an empty box": () => undefined,
    "one line": typeWord,
    "two lines": () => (typeWord(), world.keys("alt+enter"), typeWord()),
    "only an empty second line": () => world.keys("alt+enter"),
    "a menu": () => (world.keys(..."/model"), world.keys("enter")),
  };
  for (const [what, act] of Object.entries(boxes)) {
    await world.begin(...plan());
    act();
    await pause(900);
    show(what, seen());
    if (what === "a menu") world.keys("esc");
    await clearBox();
    await world.quiet();
    show(`${what}, at the end`, { isEmpty: agent.hasEmptyBox(world.screen()) });
  }
}

const counts = [500, 2000, 8000, 30_000];
const cases = {
  moments: async () => {
    for (const [index, [what, [plan, answer]]] of Object.entries(moments).entries()) {
      await world.begin(...plan);
      const sent = await sendNow(`m${index}`);
      if (answer) {
        await until(() => world.status() === "blocked", 9000);
        await pause(1000);
        show(`${what}, while it is open`, { times: world.timesOf(`m${index}`), again: await sendNow(`x${index}`) });
        world.keys(...answer);
      }
      show(what, { sent, ...(await afterAll(`m${index}`)) });
    }
  },
  stop: async () => {
    await world.begin(sleeps(8), says("after"));
    const sent = await sendNow("s1");
    await pause(500);
    world.keys("esc");
    await pause(1500);
    show("Esc while it waited", { sent, ...(await afterAll("s1")) });
  },
  crash: async () => {
    await world.begin(sleeps(8), says("after"));
    const sent = await sendNow("c1");
    await pause(700);
    const before = await placeOf("c1");
    await world.dieAndResume();
    show("the terminal ended while it waited, and the conversation opened again", { sent, before, ...(await afterAll("c1")) });
  },
  "size-tool": async () => {
    for (const count of counts) await size(`t${count}`, [sleeps(6), says("after")], count);
  },
  "size-answer": async () => {
    for (const count of counts) await size(`a${count}`, [says("the end", 5)], count);
  },
  "box-tool": () => box(() => [sleeps(5), says("after")]),
  "box-answer": () => box(() => [says("the end", 5)]),
};

try {
  // hc can say "still starting" to the first message sent with a condition in a new terminal.
  await world.begin(says("ready"));
  await world.quiet();
  await cases[name]();
} finally {
  world.end();
}
process.exit(0);
