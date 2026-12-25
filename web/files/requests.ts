import { type FileType, heightHeader, widthHeader } from "../../contract/files.ts";
import type { ErrorAnswer } from "../../contract/requests.ts";
import type { Ask } from "../connection.ts";
import { damaged, noConnection, type Refused, refusedBy } from "./texts.ts";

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

// The type comes from the server, which looked at the bytes, and never from the name of the file.
export function fileReader(ask: Ask): ReadFile {
  return async ({ id, name }, path) => {
    try {
      return await readAnswer(await ask(`/api/team/bots/${id}/file?path=${encodeURIComponent(path)}`), name);
    } catch {
      return { kind: "refused", ...noConnection };
    }
  };
}
