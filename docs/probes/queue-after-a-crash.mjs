import { writeFileSync } from "node:fs";
import { agent, change, deliverAll, describe, liveSession, openQueue, recover, startAgent } from "./queue.mjs";
import { pause, privateSession } from "./session.mjs";

const program = process.argv[2] ?? "hc";
const crashes = ["none", ...["before-claim", "after-claim", "after-send", "after-arrival", "after-answer"].flatMap((point) => [`machine ${point}`, `server ${point}`])];

async function attempt(crash) {
  const [what, point] = crash.split(" ");
  const session = privateSession(program);
  const conversation = `${session.root}/conversation`;
  writeFileSync(`${session.root}/agent.mjs`, agent);
  const first = openQueue(`${session.root}/queue.db`);
  [1, 2, 3].forEach((id) => first.prepare("insert into deliveries (id, bot, state) values (?, 'bot', 'waiting')").run(id));
  await startAgent(session, first, conversation);
  await deliverAll(session, first, conversation, point);
  if (what === "machine") session.killEverything();
  first.close();
  await pause(300);
  const queue = openQueue(`${session.root}/queue.db`);
  const terminal = what === "none" ? "same terminal" : await recover(session, queue, conversation);
  await deliverAll(session, queue, conversation);
  const before = describe(queue, conversation);
  const doubt = queue.prepare("select id from deliveries where state = 'unconfirmed' and session = ?").get(liveSession(queue).id);
  if (doubt) {
    change(queue, doubt.id, "cancelled");
    await deliverAll(session, queue, conversation);
  }
  const after = doubt ? `; after the user cancels it: ${describe(queue, conversation)}` : "";
  session.end();
  return `${crash}, ${terminal}: ${before}${after}`;
}

console.log("state of each message, and its copies in the conversation");
(await Promise.all(crashes.map(attempt))).forEach((line) => console.log(line));
