import { receiptStart } from "../../core/ports/conversations.ts";
import type { Useless } from "../lines/file.ts";

export const copyOfRequest = `"type":"api-request-blob"`;

// What the result of a tool has when it says something about the turn: a work that began or stopped, an answer of the user or a receipt.
// Inside a text the quotes have a backslash before them, so an output that only names one of the fields isn't kept.
// One expression reads the line once. A search for each field took about five times longer.
const telling = new RegExp(`"(?:backgroundTaskId|resumedAgentId|task_type)":|"status":"async_launched"|"answers":\\{|${receiptStart}`);

export const uselessInWorks: readonly Useless[] = [{ content: copyOfRequest }];
export const uselessInConversation: readonly Useless[] = [{ content: `"type":"tool_result"`, unless: telling }, ...uselessInWorks];
