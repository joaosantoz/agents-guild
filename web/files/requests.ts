import { type FileType, heightHeader, widthHeader } from "../../contract/files.ts";
import type { ErrorAnswer } from "../../contract/requests.ts";
import type { Ask } from "../connection.ts";
import { damaged, noConnection, type Refused, refusedBy } from "./texts.ts";
import type { ReadSmall, Small } from "./places.ts";

export type Picture = { readonly blob: Blob; readonly width: number; readonly height: number };
export type Read = { readonly kind: "text"; readonly text: string } | ({ readonly kind: "picture" } & Picture) | ({ readonly kind: "refused" } & Refused);
export type ReadFile = (bot: { readonly id: number; readonly name: string }, path: string) => Promise<Read>;

const pictureTypes: ReadonlySet<string> = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"] satisfies readonly FileType[]);

const sizeIn = (headers: Headers, name: string): number | null => (/^[1-9]\d{0,8}$/.test(headers.get(name) ?? "") ? Number(headers.get(name)) : null);

async function readAnswer(response: Response, bot: string): Promise<Read> {
  if (!response.ok) {
    const { error } = (await response.json()) as ErrorAnswer;
    return { kind: "refused", ...refusedBy(error.code, bot) };
  }
  const type = response.headers.get("Content-Type") ?? "";
  if (!pictureTypes.has(type)) return { kind: "text", text: await response.text() };
  const [width, height] = [sizeIn(response.headers, widthHeader), sizeIn(response.headers, heightHeader)];
  if (width === null || height === null) return { kind: "refused", ...damaged };
  return { kind: "picture", blob: new Blob([await response.arrayBuffer()], { type }), width, height };
}

const mostPoints = 16_000_000;
const mostBytes = 5 * 1024 * 1024;
const without = (canAskAgain: boolean): Small => ({ kind: "none", canAskAgain });

async function smallIn(response: Response): Promise<Small> {
  if (!response.ok) return without(refusedBy(((await response.json()) as ErrorAnswer).error.code, "").canTryAgain);
  const type = response.headers.get("Content-Type") ?? "";
  const [width, height, bytes] = [sizeIn(response.headers, widthHeader), sizeIn(response.headers, heightHeader), Number(response.headers.get("Content-Length"))];
  if (pictureTypes.has(type) && width !== null && height !== null) {
    if (width * height <= mostPoints && bytes <= mostBytes) return { kind: "picture", blob: new Blob([await response.arrayBuffer()], { type }), width, height };
    await response.body?.cancel();
    return { kind: "large", width, height, bytes };
  }
  await response.body?.cancel();
  return without(false);
}

const fileOf = (bot: number, path: string): string => `/api/team/bots/${bot}/file?path=${encodeURIComponent(path)}`;

// The size comes before the bytes, so a large picture isn't read.
export function smallReader(ask: Ask): ReadSmall {
  return async (bot, path) => {
    try {
      return await smallIn(await ask(fileOf(bot, path)));
    } catch {
      return without(true);
    }
  };
}

// The type comes from the server, which looked at the bytes, and never from the name of the file.
export function fileReader(ask: Ask): ReadFile {
  return async ({ id, name }, path) => {
    try {
      return await readAnswer(await ask(fileOf(id, path)), name);
    } catch {
      return { kind: "refused", ...noConnection };
    }
  };
}
