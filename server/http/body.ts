import type { IncomingMessage } from "node:http";
import { failures } from "./answers.ts";
import { imageBodyType } from "../../contract/images.ts";
import type { Answer, Route } from "./routes.ts";

export const longestBody = 256 * 1024;

type Body = { readonly value: unknown } | { readonly refusal: Answer };

const typeOf = (request: IncomingMessage) => request.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();

async function bytesOf(request: IncomingMessage, longest: number): Promise<Buffer | null> {
  if (Number(request.headers["content-length"] ?? 0) > longest) return null;
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > longest) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function readBody(request: IncomingMessage, longest = longestBody): Promise<Body> {
  if (typeOf(request) !== "application/json") return { refusal: failures.wrongType };
  const bytes = await bytesOf(request, longest);
  if (!bytes) return { refusal: failures.bodyTooLarge };
  try {
    return { value: JSON.parse(bytes.toString("utf8")) };
  } catch {
    return { refusal: failures.invalidBody };
  }
}

export async function readBytes(request: IncomingMessage, { longest, tooLarge }: NonNullable<Route["bytes"]>): Promise<Body> {
  if (typeOf(request) !== imageBodyType) return { refusal: failures.wrongBytesType };
  const bytes = await bytesOf(request, longest);
  return bytes ? { value: bytes } : { refusal: tooLarge };
}
