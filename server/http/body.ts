import type { IncomingMessage } from "node:http";
import { failures } from "./answers.ts";
import type { Answer } from "./routes.ts";

export const longestBody = 256 * 1024;

type Body = { readonly value: unknown } | { readonly refusal: Answer };

async function bytesOf(request: IncomingMessage): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > longestBody) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function readBody(request: IncomingMessage): Promise<Body> {
  if (request.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== "application/json") return { refusal: failures.wrongType };
  const bytes = await bytesOf(request);
  if (!bytes) return { refusal: failures.bodyTooLarge };
  try {
    return { value: JSON.parse(bytes.toString("utf8")) };
  } catch {
    return { refusal: failures.invalidBody };
  }
}
