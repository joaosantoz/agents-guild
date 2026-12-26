import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { TestContext } from "node:test";

type Asked = { readonly contents?: readonly unknown[]; readonly tools?: readonly unknown[] };

// A message with "write to biscuit" makes the agent run this command.
export async function madeUpService(context: TestContext, command: string): Promise<string> {
  const partFor = ({ contents = [], tools = [] }: Asked): object => {
    const last = JSON.stringify(contents.at(-1) ?? "");
    if (!tools.length || !last.includes("write to biscuit") || last.includes("functionResponse")) return { text: "made-up answer" };
    return { functionCall: { name: "run_command", args: { CommandLine: `'${command}' message biscuit "hello from maple"`, WaitMsBeforeAsync: 9000, toolSummary: "Made-up message" } } };
  };
  const server = createServer(async (request, response) => {
    const asked = JSON.parse(Buffer.concat(await request.toArray()).toString() || "{}") as Asked;
    const isStream = request.url?.includes("stream") ?? false;
    const answer = JSON.stringify(asked.contents ? { candidates: [{ index: 0, content: { role: "model", parts: [partFor(asked)] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 }, modelVersion: "made-up" } : { models: [] });
    response.writeHead(200, { "content-type": isStream ? "text/event-stream" : "application/json" }).end(isStream ? `data: ${answer}\n\n` : answer);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  context.after(() => {
    server.close();
    server.closeAllConnections();
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
