import type { PictureType } from "./picture-size.ts";
import { pictureTypeOf } from "./files.ts";

export const lengthOfStart = 4096;

type Kind = PictureType | "pdf" | "markup" | "text";

// The system chooses the program by the ending. Every kind of this list is only shown, and none of them runs.
const kindOfEnding: Readonly<Record<string, Kind>> = {
  html: "markup",
  htm: "markup",
  svg: "markup",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  pdf: "pdf",
  txt: "text",
  md: "text",
  csv: "text",
  json: "text",
  log: "text",
};

// A letter can be cut at the end of these bytes.
function textIn(start: Uint8Array): string | null {
  if (start.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(start, { stream: true });
  } catch {
    return null;
  }
}

const matches = (kind: Kind, start: Uint8Array): boolean => {
  if (kind === "pdf") return new TextDecoder("latin1").decode(start).startsWith("%PDF-");
  if (kind === "text") return textIn(start) !== null;
  if (kind === "markup") return textIn(start)?.trimStart().startsWith("<") ?? false;
  return pictureTypeOf(start) === kind;
};

function kindOf(realPath: string): Kind | null {
  const ending = /[^/]\.([a-z]+)$/i.exec(realPath)?.[1]?.toLowerCase() ?? "";
  return Object.hasOwn(kindOfEnding, ending) ? (kindOfEnding[ending] ?? null) : null;
}

export const isOpenedKind = (realPath: string): boolean => kindOf(realPath) !== null;

export function hasItsKind(realPath: string, start: Uint8Array): boolean {
  const kind = kindOf(realPath);
  return kind !== null && matches(kind, start);
}
