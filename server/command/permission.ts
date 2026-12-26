import { once } from "node:events";
import { request } from "node:http";
import { buffer, text } from "node:stream/consumers";
import { longestHookRequest, type PermissionHookRequest, permissionPath } from "../../contract/permission.ts";

const denied = "The user denied this on the page of the team.";

function bodyWith(input: string): string {
  const whole = JSON.stringify({ input } satisfies PermissionHookRequest);
  return Buffer.byteLength(whole) <= longestHookRequest ? whole : JSON.stringify({ input: null } satisfies PermissionHookRequest);
}

const isAnswers = (value: unknown): value is Readonly<Record<string, string>> => typeof value === "object" && value !== null && !Array.isArray(value) && Object.keys(value).length > 0 && Object.values(value).every((one) => typeof one === "string");

function decisionOf({ decision, answers }: Readonly<Record<string, unknown>>, input: string): object | null {
  if (decision === "allow") return { behavior: "allow" };
  if (decision === "deny") return { behavior: "deny", message: denied };
  // The answers are the only change in what the agent asked.
  return isAnswers(answers) ? { behavior: "allow", updatedInput: { ...JSON.parse(input).tool_input, answers } } : null;
}

async function decisionFrom(socketPath: string, input: string): Promise<object | null> {
  const sent = request({ socketPath, path: permissionPath, method: "POST", headers: { "Content-Type": "application/json" } });
  sent.on("error", () => undefined);
  const answered = once(sent, "response");
  sent.end(bodyWith(input));
  const [response] = await answered;
  const answer = JSON.parse(await text(response));
  return response.statusCode === 200 ? decisionOf(answer, input) : null;
}

// Runs as the hook of the agent. Whatever fails, it says nothing and ends well, and the terminal asks.
export async function askPermission(socketPath: string): Promise<void> {
  try {
    const input = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await buffer(process.stdin));
    const decision = await decisionFrom(socketPath, input);
    if (decision === null) return;
    console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision } }));
  } catch {
    return;
  }
}
