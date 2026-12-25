import test from "node:test";
import { skip } from "./claude-team.ts";
import { answersWhileRunning } from "./claude-while-running.ts";

test("real Claude Code: a message arrives and is answered while only commands run, six times", { skip, timeout: 90_000 }, (context) =>
  answersWhileRunning(context, "command", (index) => `in the background: sleep ${70 + index}`));
