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
  | "image_not_here"
  | "image_unreadable"
  | "image_not_deleted";
