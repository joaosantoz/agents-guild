// The page shows the message of the refusal, and decides by the code only what to do next.
export type FileRefusal =
  | "bot_not_found"
  | "invalid_path"
  | "file_not_in_folder"
  | "file_not_found"
  | "not_a_file"
  | "file_too_large"
  | "file_not_shown"
  | "file_unreadable"
  | "file_changed"
  | "folder_gone"
  | "files_busy";

export type FileType = "image/png" | "image/jpeg" | "image/gif" | "image/webp" | "text/plain; charset=utf-8";
