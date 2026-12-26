import type { AttachedSpace } from "../../contract/attached-files.ts";
import type { Ask } from "../connection.ts";
import { sizeText } from "./piece.ts";

export type SpaceOwner = { readonly kind: "bot" | "room"; readonly id: number };

// Null when the server didn't say it.
export async function spaceOf(ask: Ask, { kind, id }: SpaceOwner): Promise<AttachedSpace | null> {
  try {
    const response = await ask(kind === "bot" ? `/api/team/bots/${id}/images` : `/api/rooms/${id}/images`);
    return response.ok ? ((await response.json()) as AttachedSpace) : null;
  } catch {
    return null;
  }
}

export const countIn = ({ images, files }: AttachedSpace): number => images + files.files;

function wordFor({ images, files }: AttachedSpace): string {
  if (images && files.files) return "files and images";
  const word = files.files ? "file" : "image";
  return images + files.files === 1 ? word : `${word}s`;
}

export const spaceText = (space: AttachedSpace): string => `${countIn(space)} ${wordFor(space)}, ${sizeText(space.bytes + space.files.bytes)}`;

export function stayText(count: number, name: string): string {
  const [who, them] = count === 1 ? ["It stays", "it"] : ["They stay", "them"];
  return `${who} on this computer until you delete ${them}, or remove ${name}. The daily copy doesn't have ${them}.`;
}

// One more sentence of the question before a bot or a room is removed. What is also in another place isn't deleted.
export function removedPiecesText(space: AttachedSpace | null, kind: SpaceOwner["kind"]): string {
  const isBot = kind === "bot";
  if (!space) return ` It isn't known if ${isBot ? "it" : "the room"} has files or images. If it does, they are deleted too.`;
  const [count, word, onlyHere] = [countIn(space), wordFor(space), space.onlyHere + space.files.onlyHere];
  if (!onlyHere) return "";
  if (count === 1) return isBot ? ` Its ${word} is deleted too.` : ` The ${word} of the room is deleted too.`;
  if (onlyHere >= count) return isBot ? ` Its ${count} ${word} are deleted too.` : ` The ${count} ${word} of the room are deleted too.`;
  const all = isBot ? `its ${count} ${word}` : `the ${count} ${word} of the room`;
  const others = count - onlyHere === 1 ? "The other one is also in another place, and stays." : "The others are also in another place, and stay.";
  return ` ${onlyHere} of ${all} ${onlyHere === 1 ? "is" : "are"} deleted too. ${others}`;
}
