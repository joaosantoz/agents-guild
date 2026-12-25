import type { Readable } from "node:stream";

export async function* linesOf(stream: Readable): AsyncGenerator<string, void, undefined> {
  let rest = "";
  for await (const part of stream.setEncoding("utf8")) {
    const pieces = `${rest}${part}`.split("\n");
    rest = pieces.pop() ?? "";
    yield* pieces;
  }
}
