import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import test from "node:test";
import { run } from "../running.ts";
import { fakeSession, privateSession, realHc, until } from "../sessions.ts";

const [, , ending = ""] = process.argv;

test("a session that is left", async (context) => {
  const before = {
    "never opens": "await(new(Promise)(()=>setInterval(()=>0,1000)))",
    "ignores the stop": "process.on('SIGTERM',()=>0);['on','once'].forEach((name)=>((listen)=>(process[name]=(event,...rest)=>event==='SIGTERM'?process:listen.call(process,event,...rest)))(process[name]))",
  }[ending];
  if (before) {
    const session = fakeSession(context);
    console.log(JSON.stringify({ folders: [session.folder], pids: [] }));
    const environment = { ...session.options.environment, NODE_OPTIONS: `--import=data:text/javascript,${before}` };
    const { states } = await run(context, { ...session, options: { ...session.options, environment } });
    await until(() => states.length > 0);
    return;
  }
  const session = privateSession(context, realHc() ?? "");
  const { address } = JSON.parse(session.run("run", "--bg", "--json", "--no-parent", "--", "/bin/cat"));
  const { pid } = JSON.parse(session.run("get", "--json", address));
  if (ending === "starts again") {
    context.after(() => void session.run("ls", "--json"));
    console.log(JSON.stringify({ folders: [session.folder], pids: [pid] }));
    return;
  }
  const { child } = await run(context, session);
  const other = fakeSession(context);
  writeFileSync(`${other.folder}/hold-ls`, "held\n");
  const held = spawn(other.options.command, ["ls"], { env: other.options.environment, stdio: "ignore" });
  console.log(JSON.stringify({ folders: [session.folder, other.folder], pids: [pid, child.pid, held.pid] }));
  await new Promise((resolve) => setTimeout(resolve, 15_000));
});
