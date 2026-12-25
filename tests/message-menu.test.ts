import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import type { MessageAnswer } from "../contract/requests.ts";
import { run } from "./running.ts";
import { privateSession, realHc, until } from "./sessions.ts";

const hc = realHc();
const statusCommand = (state: string) => `printf '\\033]7501;state=${state}:app=claude-code\\033\\\\'`;

test("real hc: a text sent straight to a terminal isn't typed in a menu that the agent calls idle, and arrives once after the answer", { skip: hc === null && "hc isn't installed" }, async (context) => {
  const session = privateSession(context, hc ?? "");
  const { folder } = session;
  const stand = `${folder}/claude`;
  const menu = "printf '\\033[2J\\033[H> 1. Yes\\n  2. No\\n\\nenter to confirm · esc to cancel'";
  writeFileSync(stand, `#!/bin/sh\nstty -echo\n${menu}\n${statusCommand("idle")}\nread -r key\necho "$key" >> ${folder}/typed-in-menu\nprintf '\\033[2J\\033[H> '\nwhile IFS= read -r line; do\n  echo "$line" >> ${folder}/lines\n  ${statusCommand("working")}; sleep 0.3; ${statusCommand("idle")}\ndone\n`);
  chmodSync(stand, 0o755);
  const { origin, token, states } = await run(context, session, { agents: { claude: [stand] } });
  await until(() => states.at(-1)?.terminals === "connected");
  const { address } = JSON.parse(session.run("run", "--bg", "--json", "--no-parent", "--", stand));
  const agent = () => states.at(-1)?.agents.find((each) => each.address === address);
  await until(() => agent()?.status === "idle" && session.run("read", address).includes("esc to cancel"));
  const send = async (id: number): Promise<MessageAnswer> => {
    const body = JSON.stringify({ id: `${id}`.padStart(36, "0"), createdAtMilliseconds: agent()?.createdAtMilliseconds, text: "example" });
    const response = await fetch(`${origin}/api/agents/${address}/messages`, { method: "POST", headers: { Origin: origin, Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body });
    return JSON.parse(await response.text());
  };

  assert.deepEqual(await send(1), { kind: "refused", reason: "The agent has a menu open. Answer it in its terminal, and send the message again. Nothing was typed." });
  assert.deepEqual([agent()?.heldBecause, existsSync(`${folder}/typed-in-menu`)], [null, false]);
  session.run("keys", "--json", address, "enter");
  await until(() => existsSync(`${folder}/typed-in-menu`) && !session.run("read", address).includes("esc to cancel"));
  assert.deepEqual(await send(2), { kind: "sent" });
  await until(() => existsSync(`${folder}/lines`));
  assert.deepEqual([readFileSync(`${folder}/typed-in-menu`, "utf8"), readFileSync(`${folder}/lines`, "utf8")], ["\n", "example\n"]);
});
