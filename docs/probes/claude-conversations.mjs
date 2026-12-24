import { cpSync } from "node:fs";
import { createClaudeConversations } from "../../server/adapters/claude/conversations.ts";
import { turnOf } from "../../server/core/team/turn.ts";
import { openAgent, until } from "./claude-session.mjs";
import { pause } from "./session.mjs";

const since = Date.now();
const agent = await openAgent();
const reader = createClaudeConversations(`${agent.session.root}/home`);
const settle = async () => {
  await until(() => agent.status() === "done" || agent.status() === "idle", 8000);
  await pause(1000);
};
const describe = async (mark) => {
  const found = await reader.find(agent.work, mark, since);
  if (!found) return "not found";
  const { entries } = await reader.read(agent.work, found.conversation, found.position);
  return `${JSON.stringify(turnOf(entries, mark))} in ${found.conversation.slice(0, 8)}, entries ${entries.map(({ kind, how }) => how ?? kind).join(", ")}`;
};
const report = async (what, mark) => console.log(`${what}: ${await describe(mark)}`);

try {
  agent.send("one");
  await until(() => agent.received("one") > 0, 5000);
  await settle();
  await report("a message", "one");

  agent.session.run("send", "--json", "--", agent.address, "/clear");
  await pause(1500);
  agent.behavior.delay = 3000;
  agent.send("two");
  await until(() => agent.received("two") > 0, 5000);
  await pause(700);
  agent.send("three");
  await pause(4000);
  await settle();
  await pause(3000);
  await settle();
  await report("after /clear", "two");
  await report("sent while the agent worked", "three");
  await report("before /clear, again", "one");

  agent.behavior.delay = 0;
  for (const ending of ["error 400", "error 429", "max_tokens", "refusal"]) {
    agent.behavior.ending = ending;
    agent.send(ending.replace(" ", "-"));
    await pause(4500);
    await report(ending, ending.replace(" ", "-"));
  }

  agent.behavior.ending = "end_turn";
  agent.behavior.delay = 9000;
  agent.send("stopped");
  await until(() => agent.received("stopped") > 0, 5000);
  await pause(700);
  agent.session.run("interrupt", "--json", agent.address);
  await pause(1500);
  await report("stopped before the answer", "stopped");
  await report("a mark that was never sent", "never");
  if (process.argv[2]) cpSync(`${agent.session.root}/home/.claude/projects`, process.argv[2], { recursive: true });
} finally {
  agent.end();
}
