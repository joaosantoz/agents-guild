import { once } from "node:events";
import { request } from "node:http";
import { buffer, text } from "node:stream/consumers";
import { type CommandAction, type CommandAnswer, commandPath, type CommandRequest } from "../../contract/command.ts";
import { actionOf, type Asked, textOf, usage } from "./words.ts";

const timeLimit = 60_000;
const codes = { refused: 1, wrongUse: 2, unknown: 3 };

const notUtf8 = "The text isn't in UTF-8. Nothing was sent.";

class Ending extends Error {
  readonly code: number;

  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

async function textFromInput(): Promise<string> {
  if (process.stdin.isTTY) throw new Ending(codes.wrongUse, usage);
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await buffer(process.stdin));
  } catch {
    throw new Ending(codes.wrongUse, notUtf8);
  }
}

async function complete(asked: Asked): Promise<CommandAction> {
  if (asked.kind === "message" && asked.text.includes("\ufffd")) throw new Ending(codes.wrongUse, notUtf8);
  return asked.kind === "readText" ? { kind: "message", to: asked.to, text: await textFromInput() } : asked;
}

const isNotListening = (error: unknown) => error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ECONNREFUSED");

const doubts: Readonly<Record<CommandAction["kind"], string>> = {
  message: "The message may have been saved. Before you write it again, run: team message list",
  cancel: "The message may have been cancelled. To know, run: team message list",
  bots: "Try again.",
  list: "Try again.",
};

async function ask(socketPath: string, action: CommandAction): Promise<CommandAnswer> {
  const sent = request({ socketPath, path: commandPath, method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(timeLimit) });
  sent.on("error", () => undefined);
  try {
    const answered = once(sent, "response");
    sent.end(JSON.stringify({ process: process.pid, action } satisfies CommandRequest));
    const [response] = await answered;
    const body = await text(response);
    if (response.statusCode !== 200) throw new Error("unexpected answer");
    return JSON.parse(body);
  } catch (error) {
    throw new Ending(codes.unknown, isNotListening(error) ? "The server of the team isn't running. Nothing was sent." : `The server of the team didn't answer. ${doubts[action.kind]}`);
  }
}

async function run([socketPath = "", ...words]: readonly string[]): Promise<void> {
  const asked = actionOf(words);
  if (!asked) throw new Ending(codes.wrongUse, usage);
  const answer = await ask(socketPath, await complete(asked));
  if (answer.kind === "refused") throw new Ending(codes.refused, answer.reason);
  console.log(textOf(answer));
}

await run(process.argv.slice(2)).catch((error: unknown) => {
  if (!(error instanceof Ending)) throw error;
  console.error(error.message.trimEnd());
  process.exitCode = error.code;
});
