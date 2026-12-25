import { once } from "node:events";
import { request } from "node:http";
import { buffer, text } from "node:stream/consumers";
import { longestHookRequest, type PermissionDecision, type PermissionHookRequest, permissionPath } from "../../contract/permission.ts";

const denied = "The user denied this on the page of the team.";

function bodyWith(input: string): string {
  const whole = JSON.stringify({ process: process.pid, input } satisfies PermissionHookRequest);
  return Buffer.byteLength(whole) <= longestHookRequest ? whole : JSON.stringify({ process: process.pid, input: null } satisfies PermissionHookRequest);
}

async function decisionFrom(socketPath: string, input: string): Promise<PermissionDecision | null> {
  const sent = request({ socketPath, path: permissionPath, method: "POST", headers: { "Content-Type": "application/json" } });
  sent.on("error", () => undefined);
  const answered = once(sent, "response");
  sent.end(bodyWith(input));
  const [response] = await answered;
  const { decision } = JSON.parse(await text(response));
  return response.statusCode === 200 && (decision === "allow" || decision === "deny") ? decision : null;
}

// Runs as the hook of the agent. Whatever fails, it says nothing and ends well, and the terminal asks.
export async function askPermission(socketPath: string): Promise<void> {
  try {
    const input = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await buffer(process.stdin));
    const behavior = await decisionFrom(socketPath, input);
    if (behavior === null) return;
    const decision = behavior === "allow" ? { behavior } : { behavior, message: denied };
    console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision } }));
  } catch {
    return;
  }
}
