import { type DeleteImageRequest, type ImageRefusal, type ImagesNotSeen, type ImageType, longestImageBytes, mostImages, type SavedImage } from "../../contract/images.ts";
import type { AttachedFileRefusal, AttachedSpace, FilesNotSeen } from "../../contract/attached-files.ts";
import type { ImageDeleted, ImageOpened, Images, ImageSaved } from "../core/team/images.ts";
import type { Written } from "../core/team/team-queue.ts";
import { failure, failures } from "./answers.ts";
import { servedPicture } from "./files.ts";
import type { Answer, Route } from "./routes.ts";

const refusal = (status: number, code: ImageRefusal, message: string) => failure(status, code, message);
export const imageId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const invalidId = refusal(400, "invalid_image_id", "This isn't the identifier of an image.");
const tooLarge = refusal(413, "image_too_large", "An image can have up to 10 MB.");
const notFound = refusal(404, "image_not_found", "This image doesn't exist.");
const deleted = refusal(410, "image_deleted", "This image was deleted.");

const notSaved: Readonly<Record<Exclude<ImageSaved["kind"], "saved">, Answer>> = {
  notShown: refusal(415, "not_an_image", "An image is a PNG, JPEG, GIF or WebP."),
  pictureDamaged: refusal(415, "image_damaged", "This image is damaged, or isn't complete."),
  tooManyPoints: refusal(413, "image_too_many_points", "An image can have up to 50 million points."),
  idInUse: refusal(409, "image_id_in_use", "Another image has this identifier. Nothing was saved."),
  deleted,
  notSaved: refusal(503, "image_not_saved", "The image couldn't be saved on this computer. Try again."),
};

const notOpened: Readonly<Record<Exclude<ImageOpened["kind"], "picture">, Answer>> = {
  notFound,
  deleted,
  notHere: refusal(404, "image_not_here", "This image isn't on this computer."),
  unreadable: refusal(503, "image_unreadable", "This image can't be read."),
  busy: refusal(503, "image_unreadable", "Other files are still being read. Try again."),
};

const afterDeletion: Readonly<Record<ImageDeleted["kind"], Answer>> = {
  deleted: { status: 204 },
  notFound,
  inMessage: refusal(409, "image_in_message", "A message has this image, so it wasn't deleted."),
  notDeleted: refusal(503, "image_not_deleted", "The file of this image couldn't be deleted. Try again."),
};

// Null when the field isn't right, so that a mistake in it never deletes the image of a message.
export function deletionIn(body: unknown): DeleteImageRequest | null {
  const { onlyUnsent = false }: { readonly onlyUnsent?: unknown } = typeof body === "object" && body !== null ? body : {};
  return typeof onlyUnsent === "boolean" ? { onlyUnsent } : null;
}

// Null when these aren't different images, up to the most of one message.
export function imagesIn(value: unknown = []): readonly string[] | null {
  const isList = Array.isArray(value) && value.length <= mostImages && new Set(value).size === value.length;
  return isList && value.every((id): id is string => typeof id === "string" && imageId.test(id)) ? value : null;
}

// The images and the files in the order of the message. The files say their places, and the images take the others. Null when a field isn't right.
export function attachedIn(givenImages: unknown, givenFiles: unknown = []): { readonly images: readonly string[]; readonly files: readonly string[] } | null {
  const images = imagesIn(givenImages);
  if (!images || !Array.isArray(givenFiles) || givenFiles.length > mostImages) return null;
  const places = new Map<unknown, unknown>(givenFiles.map((file: unknown) => (typeof file === "object" && file !== null && "id" in file && "position" in file ? [file.position, file.id] : [null, null])));
  const files = imagesIn([...places.values()]);
  const count = images.length + givenFiles.length;
  const isPlaced = [...places.keys()].every((position) => Number.isInteger(position) && Number(position) >= 1 && Number(position) <= count);
  if (!files || places.size !== givenFiles.length || !isPlaced || files.some((id) => images.includes(id))) return null;
  const left = [...images];
  return { images: Array.from({ length: count }, (_, index) => String(places.get(index + 1) ?? left.shift())), files };
}

const unusable = {
  notFound: refusal(404, "image_not_found", "One of these images wasn't saved. Nothing was sent."),
  deleted: refusal(410, "image_deleted", "One of these images was deleted. Nothing was sent."),
  notHere: refusal(404, "image_not_here", "One of these images isn't on this computer. Nothing was sent."),
};

const unusableFile = {
  notFound: failure(404, "attached_file_not_found" satisfies AttachedFileRefusal, "One of these files wasn't saved. Nothing was sent."),
  deleted: failure(410, "attached_file_deleted" satisfies AttachedFileRefusal, "One of these files was deleted. Nothing was sent."),
  notHere: failure(404, "attached_file_not_here" satisfies AttachedFileRefusal, "One of these files isn't on this computer. Nothing was sent."),
};

const typesText = (types: readonly ImageType[]): string => types.map((type) => type.slice("image/".length).toUpperCase()).join(", ").replace(/, ([^,]+)$/, " and $1");

const inMegabytes = (bytes: number): number => Math.floor(bytes / (1024 * 1024));

type Limits = Extract<Written, { readonly kind: "imagesNotSeen"; readonly because: "limits" }>["limits"];

const limitsOfFiles = (most: Limits["mostBytesOfFile"]): string => (most ? ` The agent opens only a text of up to ${inMegabytes(most["text/plain"])} MB and a PDF of up to ${inMegabytes(most["application/pdf"])} MB.` : "");

export function imagesRefused(refused: Extract<Written, { readonly kind: "imageRefused" | "imagesNotSeen" }>): Answer {
  if (refused.kind === "imageRefused") return (refused.isFile ? unusableFile : unusable)[refused.because];
  const { because, bots } = refused;
  const names = bots.map(({ name }) => name).join(", ");
  if (refused.isFile) {
    const messages = { agent: "Can't open the files of a message", offAndOn: "Open the files of a message after you turn them off and on", limits: "Can't open one of these files" };
    const message = `${messages[because]}: ${names}.${refused.because === "limits" ? limitsOfFiles(refused.limits.mostBytesOfFile) : ""} Nothing was sent.`;
    return { status: 409, body: { error: { code: "files_not_seen", message, because, bots } satisfies FilesNotSeen & { readonly code: AttachedFileRefusal; readonly message: string } } };
  }
  const messages = { agent: `Can't see images: ${names}.`, offAndOn: `See images after you turn them off and on: ${names}.`, limits: `Can't open one of these images: ${names}.` };
  const limits = refused.because === "limits" ? ` The agent opens only ${typesText(refused.limits.types)} of up to ${inMegabytes(refused.limits.mostBytes)} MB.` : "";
  const message = `${messages[because]}${limits} Nothing was sent.`;
  return { status: 409, body: { error: { code: "images_not_seen", message, because, bots } satisfies ImagesNotSeen & { readonly code: ImageRefusal; readonly message: string } } };
}

const numberIn = (text = ""): number | null => (/^[1-9]\d{0,14}$/.test(text) ? Number(text) : null);

const spaceRoute = (images: Pick<Images, "spaceOf">, pattern: string, ownerOf: (id: number) => Parameters<Images["spaceOf"]>[0]): Route => ({
  method: "GET",
  pattern,
  answer: ({ parameters }) => {
    const id = numberIn(parameters["id"]);
    return id ? { status: 200, body: images.spaceOf(ownerOf(id)) satisfies AttachedSpace } : failures.notFound;
  },
});

export function imageRoutes(images: Pick<Images, "save" | "open" | "delete" | "deleteIfUnsent" | "spaceOf">): readonly Route[] {
  const pattern = "/api/team/images/:id";
  return [
    spaceRoute(images, "/api/team/bots/:id/images", (bot) => ({ bot })),
    spaceRoute(images, "/api/rooms/:id/images", (room) => ({ room })),
    {
      method: "POST",
      pattern,
      bytes: { longest: longestImageBytes, tooLarge },
      answer: async ({ parameters: { id = "" }, body }) => {
        if (!imageId.test(id) || !Buffer.isBuffer(body)) return invalidId;
        const result = await images.save(id, body);
        return result.kind === "saved" ? { status: 200, body: result.image satisfies SavedImage } : notSaved[result.kind];
      },
    },
    {
      method: "GET",
      pattern,
      answer: async ({ parameters: { id = "" } }) => {
        if (!imageId.test(id)) return invalidId;
        const image = await images.open(id);
        return image.kind === "picture" ? servedPicture(image) : notOpened[image.kind];
      },
    },
    {
      method: "POST",
      pattern: `${pattern}/delete`,
      answer: async ({ parameters: { id = "" }, body }) => {
        if (!imageId.test(id)) return invalidId;
        const asked = deletionIn(body);
        if (!asked) return failures.invalidBody;
        const { kind } = await (asked.onlyUnsent ? images.deleteIfUnsent(id) : images.delete(id));
        return afterDeletion[kind];
      },
    },
  ];
}
