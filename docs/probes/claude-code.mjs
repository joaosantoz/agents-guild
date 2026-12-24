import { spawn } from "node:child_process";
import { openAgent, until } from "./claude-session.mjs";
import { pause } from "./session.mjs";

async function newConversation() {
  const agent = await openAgent();
  agent.send("one");
  await until(() => agent.status() === "done", 5000);
  await pause(500);
  agent.session.run("send", "--json", "--", agent.address, "/clear");
  await pause(1500);
  agent.send("two");
  await until(() => agent.received("two") > 0, 5000);
  const found = agent.conversations().map(({ isFirst, text }) => `${isFirst ? "first" : "new"} file has ${["one", "two"].filter((mark) => text.includes(`id=\\"${mark}\\"`))}`);
  agent.end();
  return `after /clear: ${found.join(", ")}`;
}

async function earlyStop() {
  const agent = await openAgent();
  agent.behavior.delay = 9000;
  agent.send("one");
  await until(() => agent.received("one") > 0, 5000);
  await pause(700);
  agent.session.run("interrupt", "--json", agent.address);
  await pause(1000);
  agent.behavior.delay = 0;
  agent.send("two");
  await until(() => agent.received("two") > 0, 5000);
  const copies = `copies of message one: ${agent.received("one")}, of message two: ${agent.received("two")}`;
  agent.end();
  return `a Stop before the answer, then another message: ${copies}`;
}

async function statusBeforeLine() {
  const agent = await openAgent();
  const events = spawn("hc", ["events", "--json"], { env: agent.session.environment, stdio: ["ignore", "pipe", "ignore"] });
  const stopped = [];
  events.stdout.on("data", (part) => String(part).includes('"state":"done"') && stopped.push(Date.now()));
  await pause(500);
  const answers = () => agent.lines().filter((line) => line.type === "assistant").length;
  const measured = [];
  for (const mark of Array.from({ length: 10 }, (_item, index) => `m${index}`)) {
    const [before, seen] = [answers(), stopped.length];
    agent.send(mark);
    await until(() => answers() > before, 5000);
    const written = Date.now();
    await until(() => stopped.length > seen, 5000);
    measured.push(written - stopped[seen]);
    await pause(200);
  }
  events.kill();
  agent.end();
  return `ms from "done" to the last line: ${measured.join(", ")}`;
}

async function badEnding(ending) {
  const agent = await openAgent();
  agent.behavior.ending = ending;
  agent.send("one");
  await until(() => agent.received("one") > 0, 5000);
  await pause(4500);
  const written = agent.lines().filter((line) => line.type === "assistant").map((line) => `${line.message.stop_reason}${line.isApiErrorMessage ? " (API error)" : ""}`);
  const status = agent.status();
  agent.end();
  return `${ending}: status ${status}, lines ${written.join(", ")}`;
}

const attempts = [newConversation, earlyStop, statusBeforeLine, ...["error 400", "error 429", "max_tokens", "refusal"].map((ending) => () => badEnding(ending))];
for (const together of [attempts.slice(0, 3), attempts.slice(3)]) {
  (await Promise.all(together.map((attempt) => attempt()))).forEach((line) => console.log(line));
}
