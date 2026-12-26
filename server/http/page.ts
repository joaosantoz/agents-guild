import { readdir, readFile, realpath } from "node:fs/promises";
import { extname, join, relative, sep } from "node:path";

export type PageFile = {
  readonly type: string;
  readonly content: Buffer;
};

export type Page = ReadonlyMap<string, PageFile>;

const types: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

export async function readPage(folder: string): Promise<Page> {
  const root = await realpath(folder);
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const paths = entries.filter((entry) => entry.isFile()).map(({ parentPath, name }) => join(parentPath, name));
  const files = await Promise.all(
    paths.map(async (path) => {
      if ((await realpath(path)) !== path) return [];
      const address = `/${relative(root, path).split(sep).join("/")}`;
      return [[address === "/index.html" ? "/" : address, { type: types[extname(path)] ?? "application/octet-stream", content: await readFile(path) }] as const];
    }),
  );
  return new Map(files.flat());
}
