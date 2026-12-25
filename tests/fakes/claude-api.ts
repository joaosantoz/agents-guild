import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { TestContext } from "node:test";

export const madeUpKey = `sk-ant-api03-${"x".repeat(80)}`;

type Block = { readonly start: object; readonly delta: object; readonly reason: "end_turn" | "tool_use" };

const plain = (text: string): Block => ({ start: { type: "text", text: "" }, delta: { type: "text_delta", text }, reason: "end_turn" });

// A message with "in the background: sleep 3" makes the agent start that command and go on. Its end has an answer of its own.
function blockFor(messages: readonly { readonly role: string; readonly content: unknown }[], hasTools: boolean): Block {
  const last = JSON.stringify(messages.findLast(({ role }) => role === "user")?.content ?? "");
  if (last.includes("<task-notification>")) return plain("the command ended");
  const [, command] = /in the background: (sleep \d+)/.exec(last) ?? [];
  if (!hasTools || !command || last.includes('"tool_result"')) return plain("made-up answer");
  const input = { command, description: `Made-up ${command}`, run_in_background: true };
  return { start: { type: "tool_use", id: `toolu_${randomUUID().replaceAll("-", "")}`, name: "Bash", input: {} }, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) }, reason: "tool_use" };
}

function answer(response: ServerResponse, model: unknown, { start, delta, reason }: Block): void {
  const message = { id: `msg_${randomUUID()}`, type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
  const events = [
    { type: "message_start", message },
    { type: "content_block_start", index: 0, content_block: start },
    { type: "content_block_delta", index: 0, delta },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: reason, stop_sequence: null }, usage: { output_tokens: 1 } },
    { type: "message_stop" },
  ];
  response.writeHead(200, { "content-type": "text/event-stream" }).end(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""));
}

export async function madeUpApi(context: TestContext): Promise<string> {
  const server = createServer(async (request, response) => {
    const body = JSON.parse(Buffer.concat(await request.toArray()).toString() || "{}");
    if (body.messages && !request.url?.includes("count_tokens")) return answer(response, body.model, blockFor(body.messages, Boolean(body.tools?.length)));
    return response.writeHead(200, { "content-type": "application/json" }).end(`{"input_tokens":1}`);
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  context.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}
