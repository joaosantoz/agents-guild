import { botHeader, type FileType, heightHeader, type OpenFileRequest, pathHeader, widthHeader } from "../../contract/files.ts";
import type { ErrorAnswer } from "../../contract/requests.ts";
import type { Ask } from "../connection.ts";
import { damaged, noConnection, notKnownIfOpened, outsideRefusedBy, type Refused, refusedBy } from "./texts.ts";
import type { ReadSmall, Small } from "./places.ts";

// The real path of the file, and the bot that has its folder. Without a bot, the folder is one of the configuration.
export type FilePlace = { readonly path: string; readonly bot: number | null };
export type Picture = { readonly blob: Blob; readonly width: number; readonly height: number; readonly place: FilePlace };
export type Read = { readonly kind: "text"; readonly text: string; readonly place: FilePlace } | ({ readonly kind: "picture" } & Picture) | ({ readonly kind: "refused" } & Refused);
type Writer = { readonly id: number; readonly name: string };
export type Outside = { readonly kind: "opened" } | ({ readonly kind: "refused"; readonly code: string | null } & Refused);
export type OpenOutside = (bot: Writer, path: string) => Promise<Outside>;
export type ReadFile = (bot: Writer, path: string) => Promise<Read>;

const pictureTypes: ReadonlySet<string> = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"] satisfies readonly FileType[]);

const sizeIn = (headers: Headers, name: string): number | null => (/^[1-9]\d{0,8}$/.test(headers.get(name) ?? "") ? Number(headers.get(name)) : null);

function placeIn(headers: Headers, bot: number, path: string): FilePlace {
  const real = headers.get(pathHeader);
  if (real === null) return { path, bot };
  const owner = headers.get(botHeader);
  return { path: decodeURIComponent(real), bot: owner === null ? null : Number(owner) };
}

async function readAnswer(response: Response, bot: Writer, path: string): Promise<Read> {
  if (!response.ok) {
    const { error } = (await response.json()) as ErrorAnswer;
    return { kind: "refused", ...refusedBy(error.code, bot.name, path) };
  }
  const place = placeIn(response.headers, bot.id, path);
  const type = response.headers.get("Content-Type") ?? "";
  if (!pictureTypes.has(type)) return { kind: "text", text: await response.text(), place };
  const [width, height] = [sizeIn(response.headers, widthHeader), sizeIn(response.headers, heightHeader)];
  if (width === null || height === null) return { kind: "refused", ...damaged };
  return { kind: "picture", blob: new Blob([await response.arrayBuffer()], { type }), width, height, place };
}

const mostPoints = 16_000_000;
const mostBytes = 5 * 1024 * 1024;
const without = (canAskAgain: boolean): Small => ({ kind: "none", canAskAgain });

async function smallIn(response: Response): Promise<Small> {
  if (!response.ok) return without(refusedBy(((await response.json()) as ErrorAnswer).error.code, "", "").canTryAgain);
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
// Only what the user asked for looks in the other folders. A small picture that appears by itself never does.
export function fileReader(ask: Ask): ReadFile {
  return async (bot, path) => {
    try {
      return await readAnswer(await ask(`${fileOf(bot.id, path)}&folders=all`), bot, path);
    } catch {
      return { kind: "refused", ...noConnection };
    }
  };
}

// Only a click or a key of the user asks for this, never a text that arrives.
export function outsideOpener(ask: Ask): OpenOutside {
  return async (bot, path) => {
    try {
      const response = await ask(`/api/team/bots/${bot.id}/open-file`, { path, folders: "all" } satisfies OpenFileRequest);
      if (response.ok) return { kind: "opened" };
      const { error } = (await response.json()) as ErrorAnswer;
      return { kind: "refused", code: error.code, ...outsideRefusedBy(error.code, bot.name, path) };
    } catch {
      return { kind: "refused", code: null, ...notKnownIfOpened };
    }
  };
}
