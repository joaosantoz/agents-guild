import type { ImagesSpace } from "./images.ts";

// A file that isn't an image and goes with a message. The page sends its bytes, as for an image, and its name in "name" of the address.
export const longestAttachedText = 1024 * 1024;
export const longestAttachedPdf = 10 * 1024 * 1024;
export const longestAttachedName = 120;

export type AttachedFileType = "text/plain" | "application/pdf";

export type AttachedFile = {
  readonly id: string;
  readonly type: AttachedFileType;
  // The name that the user gave, without what could be a path, hide or turn the text.
  readonly name: string;
  readonly bytes: number;
};

// A file of a message. "position" is its place, from 1, among all that the message has. The images take the other places, in their order.
export type NewFile = { readonly id: string; readonly position: number };
export type ShownFile = AttachedFile & { readonly position: number; readonly isDeleted: boolean };

// With "files_not_seen", and nothing was saved. "agent": the agent of these bots doesn't open files. "limits": it doesn't open one of this kind or size.
export type FilesNotSeen = { readonly because: "agent" | "offAndOn" | "limits"; readonly bots: readonly { readonly bot: number; readonly name: string }[] };

export type FilesSpace = { readonly files: number; readonly bytes: number; readonly onlyHere: number };
// The images are counted alone, and the files beside them.
export type AttachedSpace = ImagesSpace & { readonly files: FilesSpace };

// "attached_file_deleted" was deleted by the user. "attached_file_not_here" has its line in the database and no file, as after going back to a copy.
export type AttachedFileRefusal =
  | "invalid_file_id"
  | "invalid_file_name"
  | "attached_file_empty"
  | "attached_file_too_large"
  | "attached_file_encoding"
  | "attached_file_is_image"
  | "attached_file_kind"
  | "file_id_in_use"
  | "attached_file_not_saved"
  | "attached_file_not_found"
  | "attached_file_deleted"
  | "attached_file_in_message"
  | "attached_file_not_here"
  | "attached_file_unreadable"
  | "attached_file_not_deleted"
  | "files_not_seen";
