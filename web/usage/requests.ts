import type { ErrorAnswer } from "../../contract/requests.ts";
import type { UsageView } from "../../contract/usage.ts";
import type { Ask } from "../connection.ts";

export type Sent = { readonly kind: "done"; readonly answer: UsageView } | { readonly kind: "refused"; readonly message: string };

export async function askUsage(ask: Ask, project: number | null): Promise<Sent> {
  try {
    const response = await ask(project === null ? "/api/usage" : `/api/usage?project=${project}`);
    const answer: unknown = await response.json();
    return response.ok ? { kind: "done", answer: answer as UsageView } : { kind: "refused", message: (answer as ErrorAnswer).error.message };
  } catch {
    return { kind: "refused", message: "The server didn't answer. It is safe to try again." };
  }
}
