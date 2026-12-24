import { randomUUID } from "node:crypto";
import { pause } from "./session.mjs";
import { emptyBox, openWorld, screenOf, startServer, terminalOf, until } from "./team-with-claude-code.mjs";

const names = ["ana", "bia", "cid"];
const mostAnswers = 40;

async function attempt(hc, signal) {
  const answers = new Map(names.map((name) => [name, []]));
  let given = 0;
  let server = null;
  const world = await openWorld(hc, names, (text) => {
    given += 1;
    if (given > mostAnswers) {
      server?.child.kill("SIGKILL");
      throw new Error("too many answers");
    }
    const [, name] = /You are (\w+), in the room/.exec(text) ?? [];
    return name ? (answers.get(name).shift() ?? "PASS") : `private answer to ${text.includes("typed-by-hand") ? "the terminal" : "a direct message"}`;
  });
  const { root, api, rows, received } = world;
  const said = [];
  const say = (text) => said.push(`  ${text}`);
  const willSay = (texts) => Object.entries(texts).forEach(([name, list]) => answers.get(name).push(...list));
  const messages = () => rows("select coalesce(bot.name, message.author) as author, text, depth from message left join bot on bot.id = author_bot where room is not null order by message.id");
  const calls = () => rows("select bot.name, delivery.state, delivery.reason from delivery join bot on bot.id = delivery.bot where delivery.room is not null order by coalesce((select min(sending_ms) from mark where mark.delivery = delivery.id), delivery.ended_ms), delivery.id");
  const isQuiet = () => rows("select 1 from delivery where ended_ms is null").length === 0;
  const shown = (from) => messages().slice(from).map(({ author, text }) => `${author}: ${text}`).join(" | ");
  const callsFrom = (from) => calls().slice(from).map(({ name, state, reason }) => `${name} ${state}${reason ? ` (${reason})` : ""}`).join(", ");
  server = await startServer(world);
  const write = (text, ...bots) => server.postTo("rooms/1/messages", { id: randomUUID(), text, bots });
  const checks = [];
  const check = (what, isRight) => checks.push([what, isRight]);
  const part = () => ({ messages: messages().length, calls: calls().length });
  const overlaps = () => rows("select bot.name, state, reason, (select min(sending_ms) from mark where mark.delivery = delivery.id) as begins, ended_ms as ends, (select min(passed_ms) from mention where carried_by = delivery.id) as passed from delivery join bot on bot.id = delivery.bot where room is not null and session is not null order by begins")
    .flatMap((one, index, all) => all.slice(index + 1).filter(({ begins }) => begins < one.ends).map((other) => `${other.name} began ${one.ends - other.begins} ms before the end of ${one.name}, ${one.state}${one.passed ? `, which lost the turn ${other.begins - one.passed} ms before` : ""}`));
  try {
    await until("hc", () => server.isConnected());
    await server.post("projects", { name: "one", cardPrefix: "ONE" });
    for (const name of names) await server.post("bots", { project: 1, name, agent: "claude", folder: `${root}/${name}`, description: "", reusesFolder: false });
    for (const [index] of names.entries()) await server.post(`bots/${index + 1}/start`);
    await until("three bots ready", () => (server.team()?.bots ?? []).filter(({ state }) => state.kind === "ready").length === 3, 40_000);
    await server.postTo("rooms", { project: 1, name: "plans", members: [1, 2, 3] });

    let from = part();
    willSay({ ana: ["first of ana"], bia: ["PASS"], cid: ["last of cid"] });
    await write("@everyone go", 1, 2, 3);
    await until("three answers", () => calls().length === from.calls + 3 && isQuiet(), 60_000);
    say(`three bots: ${shown(from.messages)}; ${callsFrom(from.calls)}`);
    check("one at a time", overlaps().length === 0);
    check("cid read ana", received("cid").at(-1).includes("first of ana"));
    check("PASS isn't in the room", !messages().some(({ text }) => text === "PASS"));

    from = part();
    willSay({ ana: ["@bia one", "@bia three", "@bia five"], bia: ["@ana two", "@ana four"] });
    await write("@ana chain", 1);
    await until("the end of the chain", () => messages().length >= from.messages + 4 && isQuiet(), 60_000);
    await pause(3000);
    say(`chain: ${shown(from.messages)}; ${callsFrom(from.calls)}`);
    check("the chain stops at the third answer", messages().length === from.messages + 4 && calls().length === from.calls + 3);
    names.forEach((name) => answers.get(name).splice(0));

    from = part();
    willSay({ ana: ["before the direct one", "after the direct one"] });
    await write("@ana one", 1);
    await server.write(1, "a direct message");
    await write("@ana two", 1);
    await until("the direct message and the calls", isQuiet, 60_000);
    const hand = await server.openTerminal(terminalOf(world, 1));
    await hand.type(..."typed-by-hand", "\r");
    await until("the answer in the terminal", () => screenOf(world, 1).includes("private answer to the terminal"));
    await pause(3000);
    say(`direct message and typed text: ${shown(from.messages)}`);
    check("nothing private is in the room", !messages().some(({ text }) => text.includes("private")));

    from = part();
    api.held.add("slow-room");
    willSay({ ana: ["never in the room"], bia: ["after the stop"] });
    await write("@ana @bia slow-room", 1, 2);
    await until("the turn of ana", () => api.seen.some((text) => text.includes("slow-room")) && calls().some(({ name, state }) => name === "ana" && state === "arrived"));
    await hand.type("\u001b");
    await pause(1000);
    api.held.clear();
    await until("the stopped turn, and bia", () => isQuiet(), 60_000);
    names.forEach((name) => answers.get(name).splice(0));
    say(`stopped by the user: ${shown(from.messages)}; ${callsFrom(from.calls)}`);
    check("a stop posts nothing", !messages().some(({ text }) => text === "never in the room"));
    await hand.type(...Array.from({ length: 160 }, () => "\u007f"));
    await server.write(1, "after the stop");
    await emptyBox(world, server, 1);
    await until("the message after the stop", isQuiet);

    from = part();
    api.held.add("slow-server");
    willSay({ cid: ["answer without the server"], bia: ["after the server"] });
    await write("@cid @bia slow-server", 3, 2);
    await until("the turn of cid", () => calls().some(({ name, state }) => name === "cid" && state === "arrived"));
    server.child.kill(signal);
    await server.died;
    api.held.clear();
    await pause(2500);
    server = await startServer(world);
    await until("the turns after the restart", isQuiet, 60_000);
    say(`the server stopped during a turn: ${shown(from.messages)}; ${callsFrom(from.calls)}`);
    check("the answer is there once", messages().filter(({ text }) => text === "answer without the server").length === 1);

    from = part();
    await server.post("bots/1/stop");
    await until("ana off", () => server.team()?.bots.find(({ id }) => id === 1)?.state.kind !== "ready");
    willSay({ ana: ["late answer of ana"], bia: ["in the place of ana"] });
    await write("@ana @bia one is off", 1, 2);
    await until("the answer of bia", () => messages().some(({ text }) => text === "in the place of ana"));
    await server.post("bots/1/start");
    await until("the late answer", isQuiet, 60_000);
    say(`a bot that was off: ${shown(from.messages)}; ${callsFrom(from.calls)}`);
    check("the late answer comes after", messages().at(-1).text === "late answer of ana");
    say(`turns together: ${overlaps().join("; ") || "none"}`);
    check("only a stopped turn has another one beside it", overlaps().every((text) => text.includes("interrupted, which lost the turn")));
  } catch (error) {
    check(`STOPPED: ${error.message}`, false);
    say(server.log().slice(-600));
    say(JSON.stringify(calls()));
    names.forEach((_, index) => say(screenOf(world, index + 1).split("\n").filter((line) => line.trim()).slice(-14).join("\n")));
  }
  say(`${given} answers of the made-up API`);
  checks.forEach(([what, isRight]) => say(`${isRight ? "right" : "WRONG"}: ${what}`));
  server.child.kill("SIGTERM");
  await server.died;
  api.close();
  world.session.end();
  return [`${signal}:`, ...said].join("\n");
}

const hc = process.argv[2] ?? "hc";
(await Promise.allSettled(["SIGTERM", "SIGKILL"].map((signal) => attempt(hc, signal)))).forEach(({ value, reason }) => console.log(value ?? reason));
process.exit(0);
