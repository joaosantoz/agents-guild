import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";

export const madeUpKey = `sk-ant-api03-${"x".repeat(80)}`;

export const madeUpSecret = "made-up-secret";

type Block = { readonly start: object; readonly delta: object; readonly reason: "end_turn" | "tool_use" };

const plain = (text: string): Block => ({ start: { type: "text", text: "" }, delta: { type: "text_delta", text }, reason: "end_turn" });

const tool = (name: string, input: object): Block => ({ start: { type: "tool_use", id: `toolu_${randomUUID().replaceAll("-", "")}`, name, input: {} }, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) }, reason: "tool_use" });

// A message with "in the background: sleep 3" makes the agent start that command and go on. Its end has an answer of its own.
// "in the turn: sleep 3" makes it wait for the command.
// The text of a card makes it run the first command of the result, exactly as the text has it.
// "asks: touch a" makes it run that command, "subagent asks: touch a" makes a subagent run it, and "background asks: touch a" makes it go on without waiting. The command also has a word that the conversation of the user doesn't.
// "write to biscuit" makes it run the last command "guild" that it received, and the message says how many times the service received the text about it, in the system and in the messages.
// "which word?" makes it say the word of the first "the word is ..." that the service received with this request.
// The mark of an image makes it open the first one, and it says when the image itself came back.
// "take 3 s" makes the answer take that long. "with a subagent: 3" starts a subagent whose answer takes 3 s.
function blockFor(messages: readonly { readonly role: string; readonly content: unknown }[], hasTools: boolean): Block {
  const last = JSON.stringify(messages.findLast(({ role }) => role === "user")?.content ?? "");
  if (last.includes("<task-notification>")) return plain("the command ended");
  if (last.includes("which word?")) return plain(`you said ${/the word is (\w+)/.exec(JSON.stringify(messages))?.[1] ?? "nothing"}`);
  const [, seconds] = /with a subagent: (\d+)/.exec(last) ?? [];
  if (hasTools && seconds && !last.includes('"tool_result"')) return tool("Agent", { description: "Made-up subagent", prompt: `answer after ${seconds} s`, subagent_type: "general-purpose", run_in_background: true });
  const [, who, asked] = /(subagent |background )?asks: ([\w ./#-]+)/.exec(last) ?? [];
  if (hasTools && asked && !last.includes('"tool_result"')) return who === "subagent " ? tool("Agent", { description: "Made-up subagent", prompt: `asks: ${asked}`, subagent_type: "general-purpose" }) : tool("Bash", { command: `${asked} # ${madeUpSecret}`, description: "Made-up words", ...(who ? { run_in_background: true } : {}) });
  const image = /<guild-image file=\\"([^"\\]+)\\"/.exec(last)?.[1];
  if (hasTools && image && !last.includes('"tool_result"')) return tool("Read", { file_path: image });
  if (last.includes('"tool_result"') && last.includes('"type":"image"')) return plain("I received an image");
  const [, held] = /in the turn: (sleep \d+)/.exec(last) ?? [];
  if (hasTools && held && !last.includes('"tool_result"')) return tool("Bash", { command: held, description: `Made-up ${held}` });
  const [, result] = /\\n('[^']+' card result \S+ --run \d+ done) /.exec(last) ?? [];
  if (hasTools && result && !last.includes('"tool_result"')) return tool("Bash", { command: `${result} "It works"`, description: "Made-up result" });
  const [, command] = /in the background: (sleep \d+)/.exec(last) ?? [];
  if (!hasTools || !command || last.includes('"tool_result"')) return plain("made-up answer");
  return tool("Bash", { command, description: `Made-up ${command}`, run_in_background: true });
}

function messageFor(system: unknown, messages: readonly { readonly role: string; readonly content: unknown }[] = []): Block | null {
  const last = lastTextOf(messages);
  const places = [system ?? "", messages].map((place) => JSON.stringify(place));
  const command = [...places.join("").matchAll(/to use the team, run ('[^']+')/g)].at(-1)?.[1];
  if (!command || !last.includes("write to biscuit") || last.includes('"tool_result"')) return null;
  const [inSystem, inMessages] = places.map((place) => place.split(`to use the team, run ${command}`).length - 1);
  return tool("Bash", { command: `${command} message biscuit "system ${inSystem}, messages ${inMessages}"`, description: "Made-up message" });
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

const lastTextOf = (messages: readonly { readonly role: string; readonly content: unknown }[] = []) => JSON.stringify(messages.findLast(({ role }) => role === "user")?.content ?? "");

export async function madeUpApi(context: TestContext, refused: ReadonlySet<string> = new Set()): Promise<string> {
  const server = createServer(async (request, response) => {
    const body = JSON.parse(Buffer.concat(await request.toArray()).toString() || "{}");
    const [, wait] = /answer after (\d+) s/.exec(JSON.stringify(body.messages?.[0]?.content ?? "")) ?? /take (\d+) s/.exec(lastTextOf(body.messages)) ?? [];
    if (refused.has(body.model)) return response.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error: { type: "not_found_error", message: `model: ${body.model}` } }));
    if (wait) await setTimeout(Number(wait) * 1000, undefined, { ref: false });
    if (body.messages && !request.url?.includes("count_tokens")) return answer(response, body.model, (body.tools?.length && messageFor(body.system, body.messages)) || blockFor(body.messages, Boolean(body.tools?.length)));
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
