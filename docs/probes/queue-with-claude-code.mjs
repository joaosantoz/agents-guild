import { pause } from "./session.mjs";
import { emptyBox, openWorld, screenOf, startServer, terminalOf, until } from "./team-with-claude-code.mjs";

const names = ["ana", "bia"];

function compare({ rows, received }) {
  const deliveries = rows("select delivery.id, delivery.bot, delivery.state, delivery.reason, message.author, message.text from delivery join message on message.id = delivery.message order by delivery.id");
  const marks = rows("select text, delivery, kind from mark");
  const conversations = names.map(received);
  const copiesOf = (id, bot) => marks.filter(({ delivery }) => delivery === id).map(({ text }) => conversations[bot - 1].filter((content) => content.includes(`id=\\"${text}\\"`)).length);
  const known = new Set(marks.map(({ text }) => text));
  const foreign = conversations.flat().flatMap((content) => [...content.matchAll(/<guild[^>]*? id=\\"([^\\"]+)/g)].map(([, mark]) => mark)).filter((mark) => !known.has(mark));
  const table = deliveries.map(({ id, bot, state, reason, author, text }) => ({ id, to: names[bot - 1], author, text: text.slice(0, 40), state, reason, copies: copiesOf(id, bot) }));
  const wrong = table.filter(({ state, copies }) => copies.some((count) => count > 1) || (["finished", "interrupted", "failed", "arrived"].includes(state) && !copies.includes(1)) || (state === "waiting" || state === "unconfirmed"));
  return { table, wrong, foreign };
}

async function attempt(hc, signal) {
  const world = await openWorld(hc, names);
  const { root, api, stateOf, received } = world;
  const said = [];
  const say = (text) => said.push(`  ${text}`);
  let server = await startServer(world);
  try {
    await until("hc", () => server.isConnected());
    await server.post("projects", { name: "one", cardPrefix: "ONE" });
    for (const name of names) await server.post("bots", { project: 1, name, agent: "claude", folder: `${root}/${name}`, description: "", reusesFolder: false });
    for (const [index] of names.entries()) await server.post(`bots/${index + 1}/start`);
    await until("two bots ready", () => (server.team()?.bots ?? []).filter(({ state }) => state.kind === "ready").length === 2);

    await server.write(1, "please ask bia question-1");
    await until("the reply of bia", () => stateOf("reply-1") === "finished" || stateOf("reply-1") === "failed", 40_000);
    say(`exchange: ${["please ask bia question-1", "ask ana reply-1"].map((text) => `${text}: ${stateOf(text)}`).join(", ")}`);

    api.held.add("slow-1").add("slow-2");
    await server.write(1, "slow-1");
    await server.write(1, "after-1");
    await server.write(2, "slow-2");
    await server.write(2, "after-2");
    await until("two turns in the middle", () => ["slow-1", "slow-2"].every((word) => api.seen.some((text) => text.includes(word))) && stateOf("slow-1") === "arrived" && stateOf("slow-2") === "arrived");
    const second = await server.openTerminal(terminalOf(world, 2));
    await second.type("\u001b");
    await pause(1000);
    const stopping = Date.now();
    server.child.kill(signal);
    await server.died;
    say(`${signal}: the server ended after ${Date.now() - stopping} ms, with slow-1 ${stateOf("slow-1")} and slow-2 ${stateOf("slow-2")}`);
    api.held.clear();
    await pause(2500);
    server = await startServer(world);
    await until("the turn that ended without the server", () => stateOf("after-1") === "finished");
    await until("the stopped turn", () => ["interrupted", "failed"].includes(stateOf("slow-2")));
    await pause(4000);
    say(`after the restart: slow-1 ${stateOf("slow-1")}, after-1 ${stateOf("after-1")}, slow-2 ${stateOf("slow-2")}, after-2 ${stateOf("after-2")} because ${JSON.stringify(server.queueOf(2)?.deliveries[0]?.waitsBecause)}`);
    const stopped = await server.openTerminal(terminalOf(world, 2));
    await stopped.type(...Array.from({ length: 120 }, () => "\u007f"));
    await emptyBox(world, server, 2);
    await until("after-2", () => stateOf("after-2") === "finished");
    say(`after "The box is empty": after-2 ${stateOf("after-2")}`);

    const first = await server.openTerminal(terminalOf(world, 1));
    await first.type(..."/model", "\r");
    await pause(1500);
    const isOpen = /Default \(recommended\)/.test(screenOf(world, 1));
    await server.write(1, "after-the-menu");
    await pause(6000);
    say(`menu ${isOpen ? "open" : "NOT OPEN"}: after-the-menu ${stateOf("after-the-menu")} because ${JSON.stringify(server.queueOf(1)?.deliveries[0]?.waitsBecause)}, copies ${received("ana").filter((text) => text.includes("after-the-menu")).length}`);
    await first.type("\u001b");
    await emptyBox(world, server, 1);
    await until("after-the-menu", () => stateOf("after-the-menu") === "finished");
    say(`menu closed and "The box is empty": after-the-menu ${stateOf("after-the-menu")}`);
  } catch (error) {
    say(`STOPPED: ${error.message}; ${server.log().slice(-600)}`);
    say(JSON.stringify(server.team()?.queue));
    names.forEach((_, index) => say(screenOf(world, index + 1).split("\n").filter((line) => line.trim()).slice(-14).join("\n")));
  }
  const { table, wrong, foreign } = compare(world);
  table.forEach(({ id, to, author, text, state, reason, copies }) => say(`${id} to ${to} from ${author}: "${text}" ${state}${reason ? ` (${reason})` : ""}, copies ${copies.join("+") || 0}`));
  say(wrong.length || foreign.length ? `DIFFERENT: ${JSON.stringify({ wrong, foreign })}` : "the conversations and the database agree: nothing lost, nothing repeated");
  server.child.kill("SIGTERM");
  await server.died;
  api.close();
  world.session.end();
  return [`${signal}:`, ...said].join("\n");
}

const hc = process.argv[2] ?? "hc";
(await Promise.allSettled(["SIGTERM", "SIGKILL"].map((signal) => attempt(hc, signal)))).forEach(({ value, reason }) => console.log(value ?? reason));
process.exit(0);
