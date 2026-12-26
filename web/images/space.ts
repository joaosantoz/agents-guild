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

// One more sentence of the question before a bot or a room is removed. An image that is also in another place isn't deleted.
export function removedImagesText(space: ImagesSpace | null): string {
  if (!space) return " It isn't known if it has images, which are deleted too.";
  if (!space.onlyHere) return "";
  return space.onlyHere === 1 ? " Its image is deleted too." : ` Its ${space.onlyHere} images are deleted too.`;
}
