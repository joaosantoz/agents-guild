import test from "node:test";
import { skip } from "./claude-team.ts";
import { answersWhileRunning } from "./claude-while-running.ts";

test("real Claude Code: a message arrives and is answered while only subagents run, six times", { skip, timeout: 90_000 }, (context) =>
  answersWhileRunning(context, "subagent", (index) => `with a subagent: ${70 + index}`));
