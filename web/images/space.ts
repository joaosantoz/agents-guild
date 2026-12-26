import type { ImagesSpace } from "../../contract/images.ts";
import type { Ask } from "../connection.ts";

export type SpaceOwner = { readonly kind: "bot" | "room"; readonly id: number };

// Null when the server didn't say it.
export async function spaceOf(ask: Ask, { kind, id }: SpaceOwner): Promise<ImagesSpace | null> {
  try {
    const response = await ask(kind === "bot" ? `/api/team/bots/${id}/images` : `/api/rooms/${id}/images`);
    return response.ok ? ((await response.json()) as ImagesSpace) : null;
  } catch {
    return null;
  }
}

const megabyte = 1024 * 1024;

export function spaceText({ images, bytes }: ImagesSpace): string {
  const size = bytes < megabyte ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / megabyte).toFixed(1)} MB`;
  return `${images} ${images === 1 ? "image" : "images"}, ${size}`;
}

export function stayText(images: number, name: string): string {
  const [who, them] = images === 1 ? ["It stays", "it"] : ["They stay", "them"];
  return `${who} on this computer until you delete ${them}, or remove ${name}. The daily copy doesn't have ${them}.`;
}

// One more sentence of the question before a bot or a room is removed. An image that is also in another place isn't deleted.
export function removedImagesText(space: ImagesSpace | null, kind: SpaceOwner["kind"]): string {
  const isBot = kind === "bot";
  if (!space) return ` It isn't known if ${isBot ? "it" : "the room"} has images. If it does, they are deleted too.`;
  const { images, onlyHere } = space;
  if (!onlyHere) return "";
  if (images === 1) return isBot ? " Its image is deleted too." : " The image of the room is deleted too.";
  if (onlyHere >= images) return isBot ? ` Its ${images} images are deleted too.` : ` The ${images} images of the room are deleted too.`;
  const all = isBot ? `its ${images} images` : `the ${images} images of the room`;
  const others = images - onlyHere === 1 ? "The other one is also in another place, and stays." : "The others are also in another place, and stay.";
  return ` ${onlyHere} of ${all} ${onlyHere === 1 ? "is" : "are"} deleted too. ${others}`;
}
