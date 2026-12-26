import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createMessages } from "../server/core/messages/messages.ts";
import { parseAddress } from "../server/core/ports/address.ts";
import { type SendReport, type Session, TerminalsError } from "../server/core/ports/terminals.ts";
import { afterEvent } from "../server/core/team/delivery.ts";
import { isSameTerminal } from "../server/core/team/rules.ts";
import { boxWithText, complete, deliveringWorld, failed, interrupted } from "./delivering-world.ts";
import { png } from "./pictures.ts";
import { writeInRoom } from "./room-messages.ts";

const minute = 60_000;
type World = Awaited<ReturnType<typeof deliveringWorld>>;

test("a message goes out, arrives, and ends when the conversation is quiet for 2 s, and then the next one goes", async (context) => {
  const world = await deliveringWorld(context);
  world.fromUser("one", 1);
  world.fromUser("two", 1);
  await world.look(1);
  assert.deepEqual(world.terminals.sent, [{ to: "t1", text: `<guild id="m1" from="user">\none\n</guild>`, onlyIfIdle: true }]);
  assert.deepEqual(world.states(), ["sending", "waiting"]);
  world.receives(1);
  await world.look(1);
  assert.deepEqual(world.states(), ["arrived", "waiting"]);
  world.tell(1, { kind: "reply", text: "Hello" }, complete);
  await world.look(1);
  assert.equal(world.timers.size, 0);
  world.status(1, "done");
  await world.look(1);
  await world.advance(1000);
  assert.deepEqual(world.states(), ["arrived", "waiting"]);
  await world.advance(2000);
  assert.deepEqual(world.states(), ["finished", "sending"]);
  assert.deepEqual(world.terminals.sent.map(({ onlyIfIdle }) => onlyIfIdle), [true, false]);
  assert.deepEqual(world.rows("select author, author_bot, text from message where id = (select answer from delivery where id = 1)"), [["bot", 1, "Hello"]]);
  assert.deepEqual(world.errors, []);
});

test("the last line that comes after the status is still part of the turn", async (context) => {
  const world = await deliveringWorld(context);
  world.fromUser("one", 1);
  await world.look(1);
  world.receives(1);
  await world.look(1);
  world.status(1, "done");
  await world.look(1);
  await world.advance(3000);
  assert.deepEqual(world.states(), ["arrived"]);
  world.tell(1, { kind: "reply", text: "late" }, complete);
  await world.advance(5000);
  assert.deepEqual(world.states(), ["finished"]);
});

test("without its mark, a send is in doubt after 20 s, nothing else goes out, and a late mark solves it", async (context) => {
  const world = await deliveringWorld(context);
  world.terminals.onSend = async () => ({ kind: "unconfirmed" });
  world.fromUser("one", 1);
  world.fromUser("two", 1);
  await world.look(1);
  await world.advance(19_000);
  assert.deepEqual(world.states(), ["sending", "waiting"]);
  await world.advance(2000);
  assert.deepEqual([world.states(), world.reasons()[0]], [["unconfirmed", "waiting"], "no proof that it arrived"]);
  assert.equal(world.timers.size, 0);
  await world.look(1);
  assert.equal(world.terminals.sent.length, 1);
  world.receives(1);
  await world.look(1);
  assert.equal(world.states()[0], "arrived");
});

const image = "00000000-0000-4000-8000-000000000001";

function saveImage(world: World): string {
  const { images, imagesFolder, botImagesFolder } = world.team();
  const bytes = png(6, 4);
  images.add({ id: image, type: "image/png", width: 6, height: 4, bytes: bytes.length }, createHash("sha256").update(bytes).digest("hex"), 1);
  writeFileSync(join(imagesFolder, image), bytes);
  world.write("update session set reads_images = 1");
  return join(botImagesFolder, "1");
}

const withImage = { text: "look", images: [image], seenBy: ["claude"] };

// A file in the place of the folder of the bot stands for a disk that refuses the copy.
for (const place of ["a conversation", "a room"]) {
  test(`in ${place}, a message whose image can't be copied waits whole with the reason, and goes when it can`, async (context) => {
    const world = await deliveringWorld(context, ["ant"]);
    const folder = saveImage(world);
    const { queue, rooms } = world.team();
    if (place === "a room") {
      rooms.createRoom({ project: 1, name: "plans", members: [1] }, 1);
      rooms.saveMessage({ room: 1, request: image, ...withImage, text: "@ant look", expected: [1] }, 2);
    }
    if (place === "a conversation") queue.saveUserMessage({ project: 1, to: [1], ...withImage }, world.clock.now);
    writeFileSync(folder, "");
    await world.look(1);
    assert.deepEqual([world.states(), world.reasons(), world.terminals.sent], [["waiting"], ["an image couldn't be copied for the bot. The disk may be full"], []]);
    await world.advance(6000);
    assert.deepEqual([world.states(), world.terminals.sent, world.errors.length], [["waiting"], [], 1], "the log has the cause once");
    rmSync(folder);
    await world.advance(6000);
    assert.deepEqual([world.states(), world.terminals.sent.length, readdirSync(folder)], [["sending"], 1, [`${image}.png`]]);
    assert.ok(world.terminals.sent[0]?.text.includes(join(folder, `${image}.png`)));
  });
}

test("the text to go on after an error leaves the copy of the bot as it is", async (context) => {
  const world = await deliveringWorld(context, ["ant"]);
  const path = join(saveImage(world), `${image}.png`);
  world.team().queue.saveUserMessage({ project: 1, to: [1], ...withImage }, world.clock.now);
  await world.look(1);
  world.receives(1);
  await world.look(1);
  writeFileSync(path, "changed");
  world.tell(1, failed(true));
  world.status(1, "done");
  await world.look(1);
  await world.advance(2 * minute);
  assert.deepEqual([world.terminals.sent.length, world.terminals.sent[1]?.text.includes("Go on with the last message"), readFileSync(path, "utf8")], [2, true, "changed"]);
});

test("each safe refusal returns the message to the queue, which tries again after 5 s, and any other error looks for the mark", async (context) => {
  for (const reason of ["blocked", "finished", "terminalNotFound", "machineNotFound", "notIdle"] as const) {
    const world = await deliveringWorld(context, ["ant"]);
    world.terminals.onSend = async () => ({ kind: "refused", reason });
    world.fromUser("one", 1);
    await world.look(1);
    assert.deepEqual(world.states(), ["waiting"], reason);
    world.terminals.onSend = async () => ({ kind: "started" });
    await world.advance(4000);
    assert.equal(world.terminals.sent.length, 1);
    await world.advance(2000);
    assert.deepEqual([world.states(), world.terminals.sent.length], [["sending"], 2]);
  }
  const world = await deliveringWorld(context, ["ant"]);
  world.terminals.onSend = () => Promise.reject(new TerminalsError("timeout", false));
  world.fromUser("one", 1);
  await world.look(1);
  assert.deepEqual(world.states(), ["sending"]);
});

test("nothing is typed when the terminal has text, is another one, asks, works, or the bot is paused, off or held", async (context) => {
  const cases: Readonly<Record<string, (world: World) => void>> = {
    text: (world) => world.typed.add("t1"),
    created: (world) => world.write("update session set terminal_created_ms = 5 where id = 1"),
    labels: (world) => world.terminals.change("t1", { labels: {} }),
    program: (world) => world.terminals.change("t1", { isProgramRunning: false }),
    working: (world) => world.status(1, "working"),
    blocked: (world) => world.status(1, "blocked"),
    unknown: (world) => world.status(1, "unknown"),
    paused: (world) => world.team().queue.pause(1),
    off: (world) => world.team().sessions.turnOff(1, null, 1),
    held: (world) => world.write("update session set held = 'typed text' where id = 1"),
  };
  for (const [name, change] of Object.entries(cases)) {
    const world = await deliveringWorld(context, ["ant"]);
    world.fromUser("one", 1);
    change(world);
    await world.look(1);
    await world.advance(minute);
    assert.deepEqual([world.terminals.sent, world.states(), world.errors], [[], ["waiting"], []], name);
    assert.ok(world.terminals.reads <= 1, `${name} asked hc ${world.terminals.reads} times`);
  }
});

test("text typed while the terminal is read stops the send", async (context) => {
  const world = await deliveringWorld(context, ["ant"]);
  const read = world.terminals.read.bind(world.terminals);
  world.terminals.read = async (address) => {
    const terminal = await read(address);
    world.typed.add("t1");
    return terminal;
  };
  world.fromUser("one", 1);
  await world.look(1);
  assert.deepEqual([world.terminals.sent, world.states()], [[], ["waiting"]]);
});

test("an agent in done that began a turn by itself still receives the message, once, and the delivery ends right", async (context) => {
  const world = await deliveringWorld(context, ["ant"]);
  world.status(1, "done");
  world.fromUser("one", 1);
  world.terminals.onSend = async () => {
    world.status(1, "working");
    return { kind: "started" };
  };
  await world.look(1);
  world.tell(1, { kind: "reply", text: "of the other turn" });
  world.receives(1);
  await world.look(1);
  world.tell(1, { kind: "reply", text: "right" }, complete);
  world.status(1, "done");
  await world.look(1);
  await world.advance(5000);
  assert.deepEqual([world.states(), world.terminals.sent.length], [["finished"], 1]);
  assert.deepEqual(world.rows("select text from message where author = 'bot'"), [["right"]]);
});

test("a stopped turn, and one without an end for 20 s, hold the session, and the next message waits for the user", async (context) => {
  for (const [entries, wait] of [[[interrupted], 3000], [[], 19_000]] as const) {
    const world = await deliveringWorld(context, ["ant"]);
    world.terminals.screens.set("t1", boxWithText);
    world.fromUser("one", 1);
    world.fromUser("two", 1);
    await world.look(1);
    world.receives(1);
    await world.look(1);
    world.tell(1, ...entries);
    world.status(1, "idle");
    await world.look(1);
    await world.advance(wait - 1500);
    assert.deepEqual(world.states(), ["arrived", "waiting"]);
    await world.advance(4000);
    assert.deepEqual([world.states(), world.held(1), world.terminals.sent.length], [["interrupted", "waiting"], "stopped", 1]);
    world.team().queue.emptyBox(1);
    await world.look(1);
    assert.deepEqual(world.states(), ["interrupted", "sending"]);
  }
});

const quoteOf = (mark: string, before = "why?") => ({ kind: "received", text: `${before} <guild id="${mark}" from="user">\nhello\n</guild>` }) as const;

async function turnWithQuotes(context: TestContext) {
  const world = await deliveringWorld(context);
  const answer = async (bot: number, text: string) => {
    world.tell(bot, { kind: "reply", text }, complete);
    world.status(bot, "done");
    await world.look(bot);
    await world.advance(3000);
  };
  const begin = async (bot: number, text: string) => {
    world.clock.now += minute;
    world.fromUser(text, bot);
    await world.look(bot);
    world.receives(bot);
    await world.look(bot);
  };
  await begin(1, "older");
  await answer(1, "the older answer");
  await begin(1, "one");
  await begin(2, "of the other bot");
  world.fromUser("next", 1);
  const answers = () => world.rows("select message.text from delivery join message on message.id = delivery.answer where delivery.bot = 1 order by delivery.id").flat();
  return { world, answer, answers };
}

test("a header that the user quotes in the middle of a turn doesn't end it, and the queue goes on", async (context) => {
  const { world, answer, answers } = await turnWithQuotes(context);
  world.tell(1, quoteOf("nobody"), quoteOf("m1"), quoteOf("m3"), quoteOf("m2"));
  await answer(1, "the answer");
  assert.deepEqual([answers(), world.held(1)], [["the older answer", "the answer"], null]);
  assert.deepEqual(world.states(), ["finished", "finished", "arrived", "sending"]);
  assert.deepEqual(world.errors, []);
});

test("a later message of the app still ends the turn before it, also after a draft", async (context) => {
  const { world, answer, answers } = await turnWithQuotes(context);
  world.write(`insert into message (project, author, text, created_ms) values (1, 'user', 'later', 1); insert into delivery (message, project, bot, state, ended_ms, reason) select max(id), 1, 1, 'cancelled', ${world.clock.now}, 'cancelled by the user' from message; insert into mark (text, delivery, kind, sending_ms) select 'm9', max(id), 'message', ${world.clock.now + 1} from delivery`);
  world.tell(1, quoteOf("m9", 'a draft with <guild id="m1" from="user"> and'));
  await answer(1, "the answer to the later one");
  assert.equal(world.states()[1], "arrived");
  await world.advance(20_000);
  assert.deepEqual([world.states()[1], world.held(1), answers()], ["interrupted", "stopped", ["the older answer"]]);
});

test("the server that starts again before the end was saved keeps the answer, and not the one of a quote", async (context) => {
  const { world, answers } = await turnWithQuotes(context);
  world.tell(1, { kind: "reply", text: "the answer" }, complete);
  await world.stop();
  world.tell(1, quoteOf("m2"), { kind: "reply", text: "about the quote" }, complete);
  world.status(1, "done");
  await world.start();
  await world.look(1);
  await world.advance(3000);
  assert.deepEqual(answers(), ["the older answer", "the answer"]);
});

test("a terminal that ended ends its delivery with what the conversation says", async (context) => {
  for (const [entries, state] of [[[complete], "finished"], [[failed(true)], "failed"], [[], "interrupted"], [[interrupted], "interrupted"]] as const) {
    const world = await deliveringWorld(context, ["ant"]);
    world.fromUser("one", 1);
    await world.look(1);
    world.receives(1);
    await world.look(1);
    world.tell(1, ...entries);
    world.terminals.finish("t1", { reason: "exited", exitCode: 143 });
    await world.look(1);
    assert.deepEqual([world.states(), world.held(1)], [[state], null]);
  }
});

test("a delivery of an ended session is solved, and the new session delivers the next message", async (context) => {
  const world = await deliveringWorld(context, ["ant"]);
  world.fromUser("one", 1);
  world.fromUser("two", 1);
  await world.look(1);
  world.terminals.finish("t1", { reason: "serverDied", exitCode: null });
  world.team().sessions.end(1, world.clock.now, null);
  world.openBot(1);
  await world.look(1);
  await world.advance(2000);
  assert.deepEqual([world.states(), world.terminals.sent.map(({ to }) => to)], [["unconfirmed", "sending"], ["t1", "t2"]]);
});

test("a direct message keeps its answer when the end of a command begins another turn", async (context) => {
  const { fromUser, look, receives, tell, status, advance, states, rows } = await deliveringWorld(context);
  fromUser("hello", 1);
  await look(1);
  receives(1);
  await look(1);
  tell(1, { kind: "reply", text: "The answer" }, complete, { kind: "began" }, { kind: "reply", text: "The command ended" }, complete);
  status(1, "idle");
  await look(1);
  await advance(3000);
  assert.deepEqual([states(), rows("select message.text from delivery join message on message.id = delivery.answer").flat()], [["finished"], ["The answer"]]);
});

async function leavesWork(context: TestContext) {
  const world = await deliveringWorld(context);
  const { fromUser, look, receives, tell, resting } = world;
  fromUser("first", 1);
  await look(1);
  receives(1);
  await look(1);
  tell(1, { kind: "reply", text: "Started" }, complete);
  fromUser("second", 1);
  await look(1);
  return {
    ...world,
    rests: async () => {
      resting.cached.add(1);
      await look(1);
      await world.advance(3000);
    },
    answers: () => world.rows("select message.text from delivery join message on message.id = delivery.answer order by delivery.id").flat(),
  };
}

test("with only work in the background the answer is saved and the next message goes, while hc says working", async (context) => {
  const { states, answers, terminals, rests, receives, look, tell, advance, resting, errors } = await leavesWork(context);
  await advance(60_000);
  assert.deepEqual([states(), terminals.sent.length], [["arrived", "waiting"], 1]);
  await rests();
  assert.deepEqual([states(), answers(), terminals.sent.length, terminals.sent[1]?.onlyIfIdle], [["finished", "sending"], ["Started"], 2, false]);
  resting.cached.clear();
  receives(1);
  await look(1);
  tell(1, { kind: "began" }, { kind: "reply", text: "Second" }, complete);
  resting.cached.add(1);
  await look(1);
  await advance(3000);
  assert.deepEqual([states(), answers(), terminals.sent.length, errors], [["finished", "finished"], ["Started", "Second"], 2, []]);
});

test("a message that enters the turn of an ended command gets its answer, and the one before keeps its own", async (context) => {
  const { states, answers, terminals, rests, tell, look, advance } = await leavesWork(context);
  await rests();
  tell(1, { kind: "began" }, { kind: "step", title: "Look" }, { kind: "received", text: terminals.sent[1]?.text ?? "" }, { kind: "reply", text: "Both" }, complete);
  await look(1);
  await advance(3000);
  assert.deepEqual([states(), answers(), terminals.sent.length], [["finished", "finished"], ["Started", "Both"], 2]);
});

test("the look before the send decides: a turn that began, an error or no answer in time hold the message", async (context) => {
  const looks: Readonly<Record<string, (bot: number) => Promise<boolean>>> = {
    "a turn began": async () => false,
    "an error": () => Promise.reject(new Error("example")),
    "no answer": () => new Promise(() => undefined),
    "the terminal began to ask": async () => true,
  };
  for (const [name, look] of Object.entries(looks)) {
    const { resting, terminals, states, rests, advance, status } = await leavesWork(context);
    resting.look = async (bot) => {
      if (name === "the terminal began to ask") status(1, "blocked");
      return look(bot);
    };
    await rests();
    await advance(20_000);
    assert.deepEqual([terminals.sent.length, states()], [1, ["arrived", "waiting"]], name);
  }
});

test("with nothing open, the look and the terminal right before the send decide, and not what was seen before", async (context) => {
  const looks: Readonly<Record<string, readonly [string, boolean]>> = { "a turn began": ["working", false], "the terminal began to ask": ["blocked", true] };
  for (const [name, [state, isAtRest]] of Object.entries(looks)) {
    const { resting, terminals, states, fromUser, look, advance, status, receives, tell } = await deliveringWorld(context);
    fromUser("first", 1);
    await look(1);
    receives(1);
    tell(1, { kind: "reply", text: "Started" }, complete);
    resting.cached.add(1);
    await look(1);
    await advance(3000);
    assert.deepEqual(states(), ["finished"], name);
    resting.look = async () => {
      status(1, state as "working");
      return isAtRest;
    };
    fromUser("second", 1);
    await look(1);
    await advance(3000);
    assert.deepEqual([terminals.sent.length, states()], [1, ["finished", "waiting"]], name);
  }
});

test("an answer isn't saved when the terminal began to ask during the look", async (context) => {
  const { resting, states, look, clock, status } = await leavesWork(context);
  resting.cached.add(1);
  await look(1);
  resting.look = async () => {
    status(1, "blocked");
    clock.now += 5000;
    return true;
  };
  await look(1);
  assert.deepEqual(states(), ["arrived", "waiting"]);
});

test("the work in the background is looked at only while hc says working", async (context) => {
  const { resting, look, status } = await leavesWork(context);
  let looks = 0;
  resting.look = async () => {
    looks += 1;
    return false;
  };
  await look(1);
  assert.equal(looks, 1);
  status(1, "blocked");
  await look(1);
  assert.equal(looks, 1);
});

test("typed text, a question and a stop hold the message also with only work in the background", async (context) => {
  const holds: Readonly<Record<string, (world: Awaited<ReturnType<typeof leavesWork>>) => void>> = {
    "typed text": ({ typed, terminalOf }) => void typed.add(terminalOf(1)),
    "a question": ({ status }) => status(1, "blocked"),
    "a stop": ({ boxes }) => void (boxes.of = () => ({ wasStopped: true, hasTypedText: false, uses: 0 })),
  };
  for (const [name, hold] of Object.entries(holds)) {
    const world = await leavesWork(context);
    hold(world);
    await world.rests();
    assert.equal(world.terminals.sent.length, 1, name);
  }
});

test("an error of the model tries again after 1, 5 and 15 minutes with the text of the app, also after a restart", async (context) => {
  const world = await deliveringWorld(context, ["ant"]);
  world.fromUser("one", 1);
  world.fromUser("two", 1);
  const turn = async (...entries: Parameters<typeof world.tell> extends [number, ...infer Rest] ? Rest : never) => {
    world.receives(1);
    await world.look(1);
    world.tell(1, ...entries);
    world.status(1, "error");
    await world.look(1);
    await world.advance(4000);
  };
  await world.look(1);
  await turn(failed(true));
  assert.deepEqual([world.states(), world.terminals.sent.length], [["arrived", "waiting"], 1]);
  await world.advance(minute);
  assert.match(world.terminals.sent.at(-1)?.text ?? "", /^<guild id="m\d+" from="app">\nThe last turn ended with an error of the model\. [^\n]*\n<\/guild>$/);
  await turn(failed(true));
  await world.stop();
  await world.start();
  await world.lookAtAll();
  await world.advance(4 * minute);
  assert.equal(world.terminals.sent.length, 2);
  await world.advance(minute);
  assert.equal(world.terminals.sent.length, 3);
  await turn({ kind: "reply", text: "Done" }, complete);
  assert.deepEqual([world.states(), world.terminals.sent.length], [["finished", "sending"], 4]);
  assert.deepEqual(world.rows("select kind from mark where delivery = 1 order by place").flat(), ["message", "go on", "go on"]);
});

test("a server that returns never types again what it was sending, and finds the mark or stays in doubt", async (context) => {
  for (const hasArrived of [true, false]) {
    const world = await deliveringWorld(context, ["ant"]);
    world.fromUser("one", 1);
    await world.look(1);
    if (hasArrived) world.receives(1);
    await world.stop();
    await world.start();
    world.clock.now += minute;
    await world.lookAtAll();
    await world.advance(minute);
    assert.deepEqual([world.states(), world.terminals.sent.length], [[hasArrived ? "arrived" : "unconfirmed"], 1]);
  }
});

test("an arrived message that the conversation lost is in doubt, and one that can't be read stays as it is", async (context) => {
  const world = await deliveringWorld(context, ["ant"]);
  world.fromUser("one", 1);
  await world.look(1);
  world.receives(1);
  await world.look(1);
  world.status(1, "idle");
  world.broken.conversations = true;
  await world.look(1);
  await world.advance(minute);
  assert.deepEqual([world.states(), new Set(world.errors).size], [["arrived"], 1]);
  world.broken.conversations = false;
  world.talk(1).length = 0;
  await world.advance(minute);
  assert.deepEqual([world.states(), world.reasons()], [["unconfirmed"], ["the conversation lost it"]]);
});

test("a bot whose send takes long, and one with an error, don't stop the others", async (context) => {
  const world = await deliveringWorld(context);
  world.terminals.onSend = ({ to }) => (to === "t1" ? new Promise((resolve) => setTimeout(resolve, 50, { kind: "started" })) : Promise.resolve({ kind: "started" }));
  world.write("update session set address = 'not an address' where bot = 2");
  world.fromUser("one", 1, 2, 3);
  await world.look(1, 2, 3);
  assert.deepEqual(world.terminals.sent.map(({ to }) => to), ["t1", "t3"]);
  assert.deepEqual(world.states(), ["sending", "waiting", "sending"]);
});

test("the answer to a room is posted once, and the next bot has its turn", async (context) => {
  const world = await deliveringWorld(context);
  assert.equal(world.team().rooms.createRoom({ project: 1, name: "plans", members: [1, 2] }, 1).kind, "created");
  writeInRoom(world.team().rooms, 1, "@ant @bay hello", world.clock.now);
  await world.look(1, 2);
  assert.equal(world.terminals.sent.length, 1);
  assert.match(world.terminals.sent[0]?.text ?? "", /^<guild id="m1" room="plans">\nYou are ant/);
  world.receives(1);
  await world.look(1);
  world.tell(1, { kind: "reply", text: "Hello" }, complete, { kind: "received", text: "and this?" }, { kind: "reply", text: "Private" }, complete);
  world.status(1, "idle");
  await world.look(1);
  await world.advance(minute);
  const posted = world.rows("select text from message where author = 'bot'");
  assert.deepEqual([world.states()[0], posted, world.errors], ["finished", [["Hello"]], []]);
  await world.look(2);
  assert.match(world.terminals.sent[1]?.text ?? "", /<guild-message from="ant">\nHello/);
});

test("two looks at the same bot never run together, and a stop waits for the send that began", async (context) => {
  const world = await deliveringWorld(context, ["ant"]);
  const answer = Promise.withResolvers<SendReport>();
  world.terminals.onSend = () => answer.promise;
  world.fromUser("one", 1);
  await world.look(1, 1, 1);
  await world.look(1);
  assert.equal(world.terminals.sent.length, 1);
  const order: string[] = [];
  const stopping = world.loop().stop().then(() => order.push("stopped"));
  await world.settle();
  order.push("answered");
  answer.resolve({ kind: "refused", reason: "notIdle" });
  await stopping;
  assert.deepEqual([order, world.states(), world.timers.size], [["answered", "stopped"], ["waiting"], 0]);
});

test("a bot with nothing to send or to follow never asks hc", async (context) => {
  const world = await deliveringWorld(context);
  await world.lookAtAll();
  assert.deepEqual([world.terminals.reads, world.timers.size], [0, 0]);
});

test("a terminal that was used while it was read is read again before the send", async (context) => {
  const world = await deliveringWorld(context, ["ant"]);
  const read = world.terminals.read.bind(world.terminals);
  world.terminals.read = async (address) => {
    const terminal = await read(address);
    if (world.terminals.reads === 1) world.uses.set("t1", 1);
    return terminal;
  };
  world.fromUser("one", 1);
  await world.look(1);
  assert.deepEqual([world.terminals.sent.length, world.states()], [0, ["waiting"]]);
  await world.advance(2000);
  assert.deepEqual([world.terminals.sent.length, world.states()], [0, ["waiting"]]);
  await world.advance(1000);
  assert.deepEqual([world.terminals.sent.length, world.terminals.reads], [1, 4]);
});

test("the mark of a cancelled delivery that appears later tells its sender once and changes no state", async (context) => {
  const world = await deliveringWorld(context);
  world.fromBot(2, 1);
  await world.look(1);
  await world.advance(21_000);
  world.team().queue.change(1, (delivery, now) => afterEvent(delivery, { kind: "cancelled", by: "user" }, now), world.clock.now);
  const isLate = "select count(*) from notice where kind = 'arrivedLate'";
  await world.look(1);
  assert.deepEqual([world.rows(isLate), world.held(1)], [[[0]], "unconfirmed message"]);
  world.receives(1);
  await world.look(1);
  await world.look(1);
  assert.deepEqual([world.rows(isLate), world.states()[0], world.errors], [[[1]], "cancelled", []]);
  const { reads } = world.terminals;
  await world.look(1);
  assert.equal(world.terminals.reads, reads);
});

const listedIn = ({ terminals }: Awaited<ReturnType<typeof deliveringWorld>>, session: Session) => terminals.live().find((terminal) => isSameTerminal(terminal, session)) ?? null;

test("text typed in a terminal is saved in its session only when the state changes, and a stop wins over it", async (context) => {
  const world = await deliveringWorld(context, ["ant"]);
  const [address, createdAtMilliseconds] = world.rows("select address, terminal_created_ms from session").flat();
  const session = { address: parseAddress(String(address)) ?? assert.fail(), createdAtMilliseconds: Number(createdAtMilliseconds) };
  const saved: (string | null)[] = [];
  const messages = createMessages({
    terminals: { ...world.terminals, read: async () => null, send: () => assert.fail(), interrupt: () => assert.fail(), screen: () => assert.fail() },
    agents: [], isReachable: () => true, answers: async () => true, onChange: () => undefined, listed: (asked) => listedIn(world, asked), now: () => world.clock.now,
    onBox: (terminal, held) => {
      saved.push(held);
      world.team().sessions.saveBox(terminal, held);
    },
  });
  [..."hello"].forEach((key) => messages.typed(session, key));
  assert.deepEqual([saved, world.held(1)], [["typed text"], "typed text"]);
  world.fromUser("one", 1);
  await world.look(1);
  assert.equal(world.terminals.sent.length, 0);
  messages.typed(session, "\r");
  assert.equal(world.held(1), "typed text");
  world.status(1, "working");
  messages.terminalsChanged();
  assert.deepEqual([saved, world.held(1), messages.boxOf(session).hasTypedText], [["typed text", null], null, false]);
  world.status(1, "idle");
  world.write("update session set held = 'typed text'");
  const restarted = createMessages({ savedHeld: () => "typed text", terminals: world.terminals as never, agents: [], isReachable: () => true, answers: async () => true, onChange: () => undefined, listed: (asked) => listedIn(world, asked), now: () => world.clock.now, onBox: world.team().sessions.saveBox });
  restarted.typed(session, "\x1b[I");
  assert.equal(world.held(1), "typed text");
  restarted.typed(session, "\r");
  assert.equal(world.held(1), "typed text");
  world.status(1, "working");
  restarted.terminalsChanged();
  assert.equal(world.held(1), null);
  world.status(1, "idle");
  messages.typed({ ...session, createdAtMilliseconds: 5 }, "a");
  assert.equal(world.held(1), null);
  messages.typed(session, "\x1b");
  messages.typed(session, "a");
  messages.typed(session, "\r");
  assert.deepEqual([saved.slice(3), world.held(1)], [["stopped"], "stopped"]);
  await world.look(1);
  assert.equal(world.terminals.sent.length, 0);
  world.write("update session set held = 'unconfirmed message'");
  world.team().sessions.saveBox(session, null);
  world.team().sessions.saveBox(session, "typed text");
  assert.equal(world.held(1), "unconfirmed message");
});

test("when the server turns a bot off, each bot with a message waiting is told once, also after a restart", async (context) => {
  for (const reason of ["opened too often", "terminal closed", "conversation not chosen"] as const) {
    const world = await deliveringWorld(context);
    world.fromBot(2, 1);
    world.fromBot(2, 1);
    world.fromUser("one", 1);
    const turnOff = () => (reason === "terminal closed" ? world.team().sessions.end(1, 5, reason) : world.team().sessions.turnOff(1, reason, 5));
    turnOff();
    await world.stop();
    await world.start();
    turnOff();
    const told = world.rows("select delivery.bot, message.text from delivery join message on message.id = delivery.message where message.author = 'app'");
    assert.deepEqual(told.flat().filter((value) => typeof value === "number"), [2]);
    const because = { "opened too often": "its terminal opened 3 times", "terminal closed": "somebody closed", "conversation not chosen": "its folder has old conversations" }[reason];
    assert.ok(String(told.flat()[1]).startsWith(`The app turned ant off, because ${because}`));
    assert.deepEqual(world.states().slice(0, 3), ["waiting", "waiting", "waiting"]);
  }
  const world = await deliveringWorld(context);
  world.fromBot(2, 1);
  world.team().sessions.turnOff(1, null, 5);
  assert.deepEqual(world.rows("select id from message where author = 'app'"), []);
});

test("each change of the conversation starts the 2 s of silence again", async (context) => {
  const world = await deliveringWorld(context, ["ant"]);
  world.fromUser("one", 1);
  await world.look(1);
  world.receives(1);
  await world.look(1);
  world.status(1, "done");
  world.tell(1, complete);
  await world.look(1);
  await world.advance(1500);
  world.tell(1, ...Array.from({ length: 20 }, () => ({ kind: "reply" as const, text: "more" })), complete);
  await world.look(1);
  await world.advance(1500);
  assert.deepEqual(world.states(), ["arrived"]);
  await world.advance(2000);
  assert.deepEqual([world.states(), world.rows("select text from message where author = 'bot'")], [["finished"], [["more"]]]);
});

test("a change that comes in the middle of a look causes another one", async (context) => {
  const world = await deliveringWorld(context, ["ant"]);
  world.status(1, "working");
  const read = world.terminals.read.bind(world.terminals);
  world.terminals.read = async (address) => {
    const terminal = await read(address);
    if (world.terminals.reads === 1) {
      world.status(1, "idle");
      world.loop().look(1);
    }
    return terminal;
  };
  world.fromUser("one", 1);
  await world.look(1);
  assert.equal(world.terminals.sent.length, 1);
});

test("the terminal is read again between the end of a turn and the next message", async (context) => {
  const world = await deliveringWorld(context, ["ant"]);
  world.fromUser("one", 1);
  world.fromUser("two", 1);
  await world.look(1);
  world.receives(1);
  world.tell(1, complete);
  world.status(1, "idle");
  await world.look(1);
  const endsAt = world.clock.now + 2000;
  world.during.read = () => world.clock.now >= endsAt && world.status(1, "working");
  await world.advance(5000);
  assert.deepEqual([world.states(), world.terminals.sent.length], [["finished", "waiting"], 1]);
});

test("a stopped loop looks at nothing more", async (context) => {
  const world = await deliveringWorld(context, ["ant"]);
  world.fromUser("one", 1);
  await world.look(1);
  assert.equal(world.timers.size, 1);
  await world.loop().stop();
  assert.equal(world.timers.size, 0);
  const { reads } = world.terminals;
  await world.look(1);
  assert.equal(world.terminals.reads, reads);
});

test("a call to hc or a reading that never answers has a limit, and then the loop looks again", async (context) => {
  const never = new Promise<never>(() => {});
  const world = await deliveringWorld(context);
  const read = world.terminals.read.bind(world.terminals);
  world.terminals.read = (address) => (address.terminal === "t1" ? never : read(address));
  world.fromUser("one", 1, 2);
  await world.look(1, 2);
  assert.deepEqual([world.states(), world.errors], [["waiting", "sending"], []]);
  await world.advance(12_000);
  assert.deepEqual(world.errors, ["1 hc get didn't answer in 12 s"]);
  world.terminals.read = read;
  await world.advance(5000);
  assert.equal(world.states()[0], "sending");

  const find = world.conversations.find;
  world.conversations.find = () => never;
  world.receives(1);
  await world.look(1);
  await world.advance(31_000);
  assert.equal(world.states()[0], "sending");
  assert.ok(world.errors.includes("1 the conversation didn't answer in 30 s"));
  world.conversations.find = find;
  await world.advance(6000);
  assert.equal(world.states()[0], "arrived");
});

test("a send that never answers is never repeated: the loop looks for its mark", async (context) => {
  const world = await deliveringWorld(context, ["ant"]);
  world.terminals.onSend = () => new Promise(() => {});
  world.fromUser("one", 1);
  world.fromUser("two", 1);
  await world.look(1);
  await world.advance(40_000);
  assert.deepEqual([world.states(), world.terminals.sent.length], [["unconfirmed", "waiting"], 1]);
  world.receives(1);
  await world.look(1);
  assert.equal(world.states()[0], "arrived");
});

test("a message goes out only after a new reading of the terminal, when the conversation took long", async (context) => {
  const world = await deliveringWorld(context, ["ant"]);
  world.fromUser("one", 1);
  world.fromUser("two", 1);
  await world.look(1);
  world.terminals.finish("t1", { reason: "serverDied", exitCode: null });
  world.team().sessions.end(1, world.clock.now, null);
  world.openBot(1);
  world.conversations.find = async () => {
    world.clock.now += 5000;
    world.status(1, "working");
    return null;
  };
  await world.look(1);
  assert.deepEqual([world.states(), world.terminals.sent.length], [["unconfirmed", "waiting"], 1]);
});

test("a delivery in doubt of an ended session doesn't disturb the turn of the new one", async (context) => {
  const world = await deliveringWorld(context, ["ant"]);
  world.fromUser("one", 1);
  world.fromUser("two", 1);
  await world.look(1);
  world.terminals.finish("t1", { reason: "serverDied", exitCode: null });
  world.team().sessions.end(1, world.clock.now, null);
  world.openBot(1);
  await world.look(1);
  world.receives(1);
  await world.look(1);
  world.tell(1, { kind: "reply", text: "Hello" }, complete);
  world.status(1, "done");
  await world.look(1);
  await world.advance(4000);
  assert.deepEqual(world.states(), ["unconfirmed", "finished"]);
});

test("a terminal that ends before the mark is found ends its delivery without another change", async (context) => {
  for (const [entries, state] of [[[complete], "finished"], [[], "interrupted"]] as const) {
    const world = await deliveringWorld(context, ["ant"]);
    world.fromUser("one", 1);
    await world.look(1);
    world.receives(1);
    world.tell(1, ...entries);
    world.terminals.finish("t1", { reason: "exited", exitCode: 143 });
    world.team().sessions.end(1, world.clock.now, null);
    await world.look(1);
    await world.advance(2000);
    assert.deepEqual(world.states(), [state]);
  }
});

test("an old doubt is searched again at a change, and not at each second of another turn", async (context) => {
  const world = await deliveringWorld(context, ["ant"]);
  world.fromUser("one", 1);
  world.fromUser("two", 1);
  await world.look(1);
  world.terminals.finish("t1", { reason: "serverDied", exitCode: null });
  world.team().sessions.end(1, world.clock.now, null);
  world.openBot(1);
  await world.look(1);
  const find = world.conversations.find;
  const searched: string[] = [];
  world.conversations.find = (folder, mark, since, last) => {
    searched.push(mark);
    return find(folder, mark, since, last);
  };
  const old = String(world.rows("select mark from delivery where id = 1").flat()[0]);
  await world.advance(15_000);
  assert.deepEqual([searched.filter((mark) => mark === old).length, searched.length > 10], [0, true]);
  await world.look(1);
  assert.equal(searched.filter((mark) => mark === old).length, 1);
});

test("a loop that stops in the middle of a look types nothing and doesn't look again", async (context) => {
  const world = await deliveringWorld(context, ["ant"]);
  const read = world.terminals.read.bind(world.terminals);
  const answer = Promise.withResolvers<void>();
  world.terminals.read = async (address) => {
    await answer.promise;
    return read(address);
  };
  world.fromUser("one", 1);
  await world.look(1);
  await world.look(1);
  const stopping = world.loop().stop();
  answer.resolve();
  await stopping;
  assert.deepEqual([world.terminals.sent.length, world.terminals.reads, world.states()], [0, 1, ["waiting"]]);
});

test("a turn that can't be read gets no new try, and a reading that never ends has a limit", async (context) => {
  const world = await deliveringWorld(context, ["ant"]);
  world.fromUser("one", 1);
  await world.look(1);
  world.receives(1);
  await world.look(1);
  world.tell(1, failed(true));
  world.status(1, "error");
  await world.look(1);
  await world.advance(4000);
  const read = world.conversations.read;
  const { reads } = world.terminals;
  await world.advance(30_000);
  assert.ok(world.terminals.reads - reads <= 1, "the wait for a new try asks hc");
  world.conversations.read = () => new Promise(() => {});
  await world.advance(3 * minute);
  assert.equal(world.terminals.sent.length, 1);
  assert.ok(world.errors.includes("1 the conversation didn't answer in 30 s"));
  world.conversations.read = read;
  await world.advance(2 * minute);
  assert.equal(world.terminals.sent.length, 2);
});

test("the search of a cancelled mark has a limit, and the next message still goes", async (context) => {
  const world = await deliveringWorld(context, ["ant"]);
  world.fromUser("one", 1);
  await world.look(1);
  await world.advance(21_000);
  world.team().queue.change(1, (delivery, now) => afterEvent(delivery, { kind: "cancelled", by: "user" }, now), world.clock.now);
  world.team().queue.emptyBox(1);
  world.fromUser("two", 1);
  const { find } = world.conversations;
  const searched: string[] = [];
  world.conversations.find = (_folder, mark) => {
    searched.push(mark);
    return new Promise(() => {});
  };
  const old = String(world.rows("select mark from delivery where id = 1").flat()[0]);
  await world.look(1);
  await world.advance(31_000);
  assert.deepEqual(world.states(), ["cancelled", "sending"]);
  world.conversations.find = (folder, mark, since, last) => {
    searched.push(mark);
    return find(folder, mark, since, last);
  };
  await world.advance(3 * minute);
  const searchesOfOld = () => searched.filter((mark) => mark === old).length;
  const before = searchesOfOld();
  assert.ok(before >= 2, "the failed search wasn't made again");
  world.receives(1);
  world.status(1, "idle");
  await world.look(1);
  const { reads } = world.terminals;
  await world.advance(10_000);
  assert.deepEqual([searchesOfOld(), world.terminals.reads - reads >= 5], [before + 1, true]);
});

test("a paused team has no timer, even when a refused message had a time for its next try", async (context) => {
  const world = await deliveringWorld(context, ["ant"]);
  world.terminals.onSend = async () => ({ kind: "refused", reason: "notIdle" });
  world.fromUser("one", 1);
  await world.look(1);
  world.team().queue.pause(1);
  await world.look(1);
  assert.equal(world.timers.size, 0);
});

for (const isSaved of [true, false]) {
  test(`after "the box is empty", a second Stop or a new text holds the terminal again, ${isSaved ? "in the database" : "even when it couldn't be saved"}`, async (context) => {
    for (const [key, held] of [["\x1b", "stopped"], ["a", "typed text"]] as const) {
      const world = await deliveringWorld(context, ["ant"]);
      world.terminals.screens.set("t1", boxWithText);
      const [address, createdAtMilliseconds] = world.rows("select address, terminal_created_ms from session").flat();
      const session = { address: parseAddress(String(address)) ?? assert.fail(), createdAtMilliseconds: Number(createdAtMilliseconds) };
      const messages = createMessages({
        terminals: world.terminals as never, agents: [], isReachable: () => true, answers: async () => true, onChange: () => undefined, listed: (asked) => listedIn(world, asked), now: () => world.clock.now,
        ...(isSaved && { onBox: world.team().sessions.saveBox }),
      });
      world.boxes.of = isSaved ? () => ({ wasStopped: false, hasTypedText: false, uses: 0 }) : messages.boxOf;
      const emptyBox = () => {
        world.team().queue.emptyBox(1);
        messages.release(String(address), session.createdAtMilliseconds);
      };
      messages.typed(session, key);
      emptyBox();
      messages.typed(session, key);
      assert.equal(world.held(1), isSaved ? held : null);
      world.fromUser("one", 1);
      await world.look(1);
      await world.advance(minute);
      assert.deepEqual([world.terminals.sent.length, world.states()], [0, ["waiting"]]);
      emptyBox();
      await world.look(1);
      assert.equal(world.terminals.sent.length, 1);
    }
  });
}

test("a look that fails is made again as it was, so a message in doubt that arrived is found", async (context) => {
  const failures = {
    "hc get": (world: World) => void (world.terminals.isReachable = false),
    conversation: (world: World) => void (world.broken.conversations = true),
    "first reading after a restart": async (world: World) => {
      await world.stop();
      await world.start();
      world.broken.conversations = true;
    },
  };
  for (const [name, fail] of Object.entries(failures)) {
    const world = await deliveringWorld(context, ["ant"]);
    world.fromUser("one", 1);
    world.fromUser("two", 1);
    await world.look(1);
    await world.advance(25_000);
    assert.deepEqual(world.states(), ["unconfirmed", "waiting"], name);
    world.receives(1);
    world.tell(1, complete);
    world.status(1, "idle");
    await fail(world);
    await world.lookAtAll();
    assert.equal(world.errors.length, 1, name);
    world.terminals.isReachable = true;
    world.broken.conversations = false;
    await world.advance(minute);
    assert.equal(world.states()[0], "finished", name);
    assert.equal(world.terminals.sent.length, 2, name);
  }
});

test("the search of a cancelled mark that fails is made again", async (context) => {
  const world = await deliveringWorld(context);
  world.fromBot(2, 1);
  await world.look(1);
  await world.advance(21_000);
  world.team().queue.change(1, (delivery, now) => afterEvent(delivery, { kind: "cancelled", by: "user" }, now), world.clock.now);
  world.receives(1);
  world.broken.conversations = true;
  await world.look(1);
  world.broken.conversations = false;
  await world.advance(minute);
  assert.deepEqual(world.rows("select count(*) from notice where kind = 'arrivedLate'"), [[1]]);
});

test("a draft typed after the box was emptied holds the terminal after a restart too", async (context) => {
  for (const [key, held] of [["\x1b", "stopped"], ["draft", "typed text"]] as const) {
    const world = await deliveringWorld(context, ["ant"]);
    world.terminals.screens.set("t1", boxWithText);
    const [address, createdAtMilliseconds] = world.rows("select address, terminal_created_ms from session").flat();
    const session = { address: parseAddress(String(address)) ?? assert.fail(), createdAtMilliseconds: Number(createdAtMilliseconds) };
    const messages = createMessages({ terminals: world.terminals as never, agents: [], isReachable: () => true, answers: async () => true, onChange: () => undefined, listed: (asked) => listedIn(world, asked), now: () => world.clock.now, onBox: world.team().sessions.saveBox });
    messages.typed(session, "a");
    messages.release(String(address), session.createdAtMilliseconds);
    world.team().queue.emptyBox(1);
    messages.typed(session, key);
    await world.stop();
    await world.start();
    world.fromUser("one", 1);
    await world.lookAtAll();
    await world.advance(minute);
    assert.deepEqual([world.held(1), world.terminals.sent.length, world.states()], [held, 0, ["waiting"]]);
  }
});
