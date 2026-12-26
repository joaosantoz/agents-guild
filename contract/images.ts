// What the page sends and receives for an image of a message.
export const longestImageBytes = 10 * 1024 * 1024;
export const imageBodyType = "application/octet-stream";

export type ImageType = "image/png" | "image/jpeg" | "image/gif" | "image/webp";

export type SavedImage = {
  readonly id: string;
  readonly type: ImageType;
  // As the user sees it, also when the photo is turned.
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
};

export const mostImages = 5;

// The images that the messages of a bot or a room have on this computer. "onlyHere": the ones that no other conversation or room shows. Only these are deleted when the bot or the room is removed.
export type ImagesSpace = { readonly images: number; readonly bytes: number; readonly onlyHere: number };

// An image of a message, in its order. A deleted one has no bytes anymore.
export type ShownImage = SavedImage & { readonly isDeleted: boolean };

// If a bot sees the images of a message. "afterOffAndOn": its terminal opened before the app gave it the rule to read them.
// "folderRefused": the path of the folder of the team has a character that the rule can't have.
// The files of a message have the same answers, in a field of their own.
export type BotImages = "seen" | "afterOffAndOn" | "agentCannot" | "folderRefused";

// With "images_not_seen", and nothing was saved. "limits": the agent of these bots doesn't open an image of this type or size.
export type ImagesNotSeen = { readonly because: "agent" | "offAndOn" | "limits"; readonly bots: readonly { readonly bot: number; readonly name: string }[] };

// The body of a deletion. With "onlyUnsent", an image that a message has stays, and the answer is "image_in_message". The page sends it when an image leaves a draft.
export type DeleteImageRequest = { readonly onlyUnsent?: boolean };

// "image_deleted" was deleted by the user. "image_not_here" has its line in the database and no file, as after going back to a copy.
export type ImageRefusal =
  | "invalid_image_id"
  | "image_too_large"
  | "not_an_image"
  | "image_damaged"
  | "image_too_many_points"
  | "image_id_in_use"
  | "image_not_saved"
  | "image_not_found"
  | "image_deleted"
  | "image_in_message"
  | "image_not_here"
  | "images_not_seen"
  | "image_unreadable"
  | "image_not_deleted";
