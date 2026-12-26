import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

export type Token = { readonly kind: "token"; readonly text: string } | { readonly kind: "none"; readonly because: "noToken" | "unsafeToken" | "wrongToken" };

const longest = 1000;
const none = (because: Extract<Token, { readonly kind: "none" }>["because"]): Token => ({ kind: "none", because });

// Only a fine-grained token begins this way. One of the classic kind can write in every repository of its user.
const fineGrained = /^github_pat_\w{20,}$/;

// The checks are made in the file that is open, so nobody puts another one in its place between them and the reading.
export async function tokenIn(path: string): Promise<Token> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch((error: NodeJS.ErrnoException) => error.code ?? "unknown");
  if (typeof file === "string") return none(file === "ENOENT" ? "noToken" : "unsafeToken");
  try {
    const entry = await file.stat();
    if (!entry.isFile() || entry.uid !== process.getuid?.() || (entry.mode & 0o077) !== 0) return none("unsafeToken");
    const text = entry.size > longest ? "" : (await file.readFile("utf8")).trim();
    return fineGrained.test(text) ? { kind: "token", text } : none("wrongToken");
  } catch {
    return none("unsafeToken");
  } finally {
    await file.close();
  }
}

// The real place, also of a file that doesn't exist yet.
export const placeOfToken = (path: string): Promise<string> => realpath(path).catch(async () => join(await realpath(dirname(path)).catch(() => dirname(path)), basename(path)));
